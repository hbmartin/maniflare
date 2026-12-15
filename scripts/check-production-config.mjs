import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'

import ts from 'typescript'

import { isMain } from './is-main.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

// These can be set outside Workers Builds. Test-only bindings are declared in
// worker/test/env.d.ts and never participate in the production type check.
const optionalRuntimeVars = new Set([
  'ANALYTICS_SQL_DISABLED',
  'EMAIL_DELIVERY',
  'GIPHY_KEY',
  'UNSUBSCRIBE_SIGNING_KEY',
])

// Wrangler treats an explicit reference to this Worker's own name as local.
const ownBindings = (config) =>
  (config.durable_objects?.bindings ?? []).filter(
    ({ script_name }) => script_name === undefined || script_name === config.name
  )

const configuredClasses = (config) => [
  ...ownBindings(config).map((binding) => binding.class_name),
  ...(config.workflows ?? []).map((workflow) => workflow.class_name),
]

export function checkConfig(config, base, exports) {
  for (const name of configuredClasses(config)) {
    if (!exports.has(name)) throw new Error(`Worker entry point does not export class ${name}.`)
  }
  const migrations = config.migrations ?? []
  const tags = migrations.map((migration) => migration.tag)
  if (tags.some((tag) => typeof tag !== 'string' || !tag) || new Set(tags).size !== tags.length)
    throw new Error('Durable Object migration tags must be nonempty and unique.')

  const previous = base?.migrations ?? []
  if (!isDeepStrictEqual(migrations.slice(0, previous.length), previous))
    throw new Error(
      'Existing Durable Object migrations must remain an exact prefix. Append a new migration.'
    )

  // Cloudflare refuses a deploy that binds a class no migration created, and
  // Wrangler only warns when there are no migrations at all. Workers Builds
  // applies D1 migrations before it deploys, so that would upgrade the
  // database under the old Worker.
  const live = liveClasses(migrations)
  for (const binding of ownBindings(config)) {
    if (!live.has(binding.class_name))
      throw new Error(
        `Durable Object ${binding.class_name} has no migration that creates it. Append one.`
      )
  }
}

function liveClasses(migrations) {
  const live = new Set()
  for (const migration of migrations) {
    for (const name of migration.new_classes ?? []) live.add(name)
    for (const name of migration.new_sqlite_classes ?? []) live.add(name)
    for (const { from, to } of migration.renamed_classes ?? []) {
      if (!live.has(from))
        throw new Error(`Migration ${migration.tag} renames ${from}, which no earlier one created.`)
      live.delete(from)
      live.add(to)
    }
    for (const { to } of migration.transferred_classes ?? []) live.add(to)
    for (const name of migration.deleted_classes ?? []) live.delete(name)
  }
  return live
}

export function checkBindings(generated, handwritten) {
  const errors = []
  for (const [name, kind] of generated) {
    const declared = handwritten.get(name)
    if (!declared) errors.push(`${name} is missing from the runtime Env`)
    else if (declared.kind !== kind)
      errors.push(`${name} is declared as ${declared.kind}, but Wrangler generates ${kind}`)
  }
  for (const [name, { optional }] of handwritten) {
    if (!generated.has(name) && !(optional && optionalRuntimeVars.has(name)))
      errors.push(`${name} is in the runtime Env but absent from the production config`)
  }
  if (errors.length) throw new Error(errors.join('\n'))
}

function parseConfig(name, source) {
  const { config, error } = ts.parseConfigFileTextToJson(name, source)
  if (error) throw new Error(`${name} could not be parsed.`)
  return config
}

function generateConfig(directory) {
  for (const path of ['worker', 'migrations', 'node_modules'])
    symlinkSync(join(root, path), join(directory, path), 'junction')
  // The deployment dry run has the same web inputs as the migration runner.
  mkdirSync(join(directory, 'web'))
  const artifact = 'web/.open-next'
  symlinkSync(join(root, artifact), join(directory, artifact), 'junction')
  cpSync(join(root, 'wrangler.jsonc'), join(directory, 'wrangler.jsonc'))
  execFileSync(process.execPath, [join(root, 'scripts/generate-production-config.mjs')], {
    cwd: directory,
    stdio: 'inherit',
    env: {
      ...process.env,
      MANIFLARE_PRODUCTION_OVERRIDES: JSON.stringify({
        accountId: 'a'.repeat(32),
        hostname: 'markets.example.test',
        databaseId: '00000000-0000-4000-8000-000000000001',
        kvNamespaceId: 'b'.repeat(32),
        mediaBucketName: 'example-media',
      }),
    },
  })
  return join(directory, '.wrangler-production.json')
}

function inspectTypes(main, generatedFile) {
  const envFile = join(root, 'backend/shared/src/runtime/env.ts')
  const tsconfigFile = join(root, 'worker/tsconfig.json')
  const { config } = ts.readConfigFile(tsconfigFile, ts.sys.readFile)
  const { options, fileNames } = ts.parseJsonConfigFileContent(config, ts.sys, join(root, 'worker'))
  const program = ts.createProgram([...fileNames, main, generatedFile, envFile], options)
  const checker = program.getTypeChecker()
  const exports = checker.getExportsOfModule(
    checker.getSymbolAtLocation(program.getSourceFile(main))
  )
  const classes = new Set(
    exports
      .filter((symbol) => {
        const declared =
          symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
        return declared.flags & ts.SymbolFlags.Class
      })
      .map((symbol) => symbol.name)
  )

  function properties(file, name) {
    const declaration = program
      .getSourceFile(file)
      .statements.find((node) => ts.isInterfaceDeclaration(node) && node.name.text === name)
    if (!declaration) throw new Error(`Expected interface ${name} in ${file}.`)
    return checker
      .getTypeAtLocation(declaration)
      .getProperties()
      .map((symbol) => {
        const property = symbol.valueDeclaration ?? symbol.declarations[0]
        const type = property.type
        // The generated runtime types and @cloudflare/workers-types are
        // separately versioned. Compare binding families, retaining app-specific
        // Queue payloads and other generic arguments in the handwritten Env.
        const kind = ts.isTypeReferenceNode(type)
          ? type.typeName.getText()
          : isStringType(type)
            ? 'string'
            : type.getText()
        return [symbol.name, { kind, optional: Boolean(symbol.flags & ts.SymbolFlags.Optional) }]
      })
  }
  checkBindings(
    new Map(
      properties(generatedFile, 'ProductionBindings').map(([name, type]) => [name, type.kind])
    ),
    new Map(properties(envFile, 'Env'))
  )
  return classes
}

function isStringType(type) {
  return (
    type.kind === ts.SyntaxKind.StringKeyword ||
    (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) ||
    (ts.isUnionTypeNode(type) && type.types.every(isStringType))
  )
}

function verify(baseRef) {
  const directory = mkdtempSync(join(tmpdir(), 'maniflare-production-check-'))
  try {
    const env = {
      ...process.env,
      CI: '1',
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_WRITE_LOGS: 'false',
    }
    const configFile = generateConfig(directory)
    const config = JSON.parse(readFileSync(configFile, 'utf8'))
    let base
    if (baseRef) {
      const sha = execFileSync(
        'git',
        ['rev-parse', '--verify', '--end-of-options', `${baseRef}^{commit}`],
        { cwd: root, encoding: 'utf8' }
      ).trim()
      base = parseConfig(
        'base wrangler.jsonc',
        execFileSync('git', ['show', `${sha}:wrangler.jsonc`], {
          cwd: root,
          encoding: 'utf8',
        })
      )
    }
    const envFile = join(directory, 'typegen.env')
    const generatedFile = join(directory, 'production-bindings.d.ts')
    writeFileSync(envFile, '')
    execFileSync(
      'pnpm',
      [
        'exec',
        'wrangler',
        'types',
        generatedFile,
        '--config',
        configFile,
        '--env-file',
        envFile,
        '--env-interface',
        'ProductionBindings',
        '--include-runtime=false',
        '--strict-vars=false',
      ],
      { cwd: root, env, stdio: 'inherit', timeout: 90_000 }
    )
    const classes = inspectTypes(resolve(root, config.main), generatedFile)
    checkConfig(config, base, classes)
    execFileSync(
      'pnpm',
      [
        'run',
        'deploy',
        '--config',
        configFile,
        '--env-file',
        envFile,
        '--dry-run',
        '--outdir',
        join(directory, 'bundle'),
      ],
      { cwd: root, env, stdio: 'inherit', timeout: 480_000 }
    )
    console.log('Production config, binding types, and Worker exports passed.')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

if (isMain(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { base: { type: 'string' } } })
    verify(values.base)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
