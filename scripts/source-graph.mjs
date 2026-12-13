import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

const aliases = {
  common: 'common/src',
  'client-common': 'client-common/src',
  shared: 'backend/shared/src',
  api: 'backend/api/src',
  '@manifold/api': 'backend/api/src',
  scheduler: 'backend/scheduler/src',
  web: 'web',
}

function importedModules(source, includeTypeOnly) {
  const imports = new Set()
  function add(node) {
    if (node && ts.isStringLiteralLike(node)) imports.add(node.text)
  }
  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const named = clause?.namedBindings
      const typeOnly =
        clause?.isTypeOnly ||
        (!clause?.name &&
          named &&
          ts.isNamedImports(named) &&
          named.elements.length > 0 &&
          named.elements.every((item) => item.isTypeOnly))
      if (includeTypeOnly || !typeOnly) add(node.moduleSpecifier)
    } else if (ts.isExportDeclaration(node)) {
      const named = node.exportClause
      const typeOnly =
        node.isTypeOnly ||
        (named &&
          ts.isNamedExports(named) &&
          named.elements.length > 0 &&
          named.elements.every((item) => item.isTypeOnly))
      if (includeTypeOnly || !typeOnly) add(node.moduleSpecifier)
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      if (includeTypeOnly || !node.isTypeOnly) add(node.moduleReference.expression)
    } else if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      add(node.arguments[0])
    } else if (
      includeTypeOnly &&
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument)
    ) {
      add(node.argument.literal)
    }

    ts.forEachChild(node, visit)
  }
  visit(source)
  return imports
}

function configOptions(config) {
  if (!config) return {}
  const { config: raw, error } = ts.readConfigFile(config, ts.sys.readFile)
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'))
  return ts.parseJsonConfigFileContent(raw, ts.sys, path.dirname(config)).options
}

export function readSourceGraph(root, { files, includeTypeOnly = true }) {
  root = path.resolve(root)
  const graph = new Map()
  const directories = new Map()
  const configs = new Map()
  const caches = new Map()
  const workspaceCache = ts.createModuleResolutionCache(root, (file) => file)
  const workspacePaths = Object.fromEntries(
    Object.entries(aliases).map(([name, folder]) => [name + '/*', [path.join(root, folder, '*')]])
  )
  workspacePaths['common/src/*'] = [path.join(root, 'common/src', '*')]
  workspacePaths['client-common/src/*'] = [path.join(root, 'client-common/src', '*')]
  const workspaceOptions = {
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    baseUrl: root,
    paths: workspacePaths,
  }
  const localSource = (resolved) => {
    if (!resolved || !resolved.startsWith(root + path.sep)) return false
    const file = path.relative(root, resolved)
    return (
      !/(^|\/)(node_modules|\.next|\.open-next|\.wrangler|dist)\//.test(file) &&
      !/^(?:common|client-common|backend\/[^/]+)\/lib\//.test(file) &&
      !file.endsWith('.d.ts') &&
      /\.[cm]?[jt]sx?$/.test(file)
    )
  }

  for (const name of files) {
    const file = path.resolve(root, name)
    if (!localSource(file) || !existsSync(file)) continue
    const directory = path.dirname(file)
    if (!directories.has(directory)) {
      directories.set(
        directory,
        ts.findConfigFile(
          directory,
          (candidate) => candidate.startsWith(root + path.sep) && existsSync(candidate)
        )
      )
    }
    const config = directories.get(directory)
    if (!configs.has(config)) {
      configs.set(config, configOptions(config))
      caches.set(
        config,
        ts.createModuleResolutionCache(root, (file) => file)
      )
    }
    const options = configs.get(config)
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      false
    )
    const edges = new Set()
    for (const request of importedModules(source, includeTypeOnly)) {
      const resolved = ts.resolveModuleName(request, file, options, ts.sys, caches.get(config))
        .resolvedModule?.resolvedFileName
      const target = localSource(resolved)
        ? resolved
        : ts.resolveModuleName(request, file, workspaceOptions, ts.sys, workspaceCache)
            .resolvedModule?.resolvedFileName
      if (localSource(target)) edges.add(path.normalize(target))
    }
    graph.set(file, edges)
  }
  return graph
}
