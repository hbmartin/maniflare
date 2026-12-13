import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'

const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const scriptFile = /\.[cm]?[jt]sx?$/
const budgetFile = 'scripts/check-bundle.mjs'

function newEntries(before, after) {
  const prior = new Map()
  for (const entry of before) prior.set(entry, (prior.get(entry) ?? 0) + 1)
  return after.filter((entry) => {
    const count = prior.get(entry) ?? 0
    if (!count) return true
    prior.set(entry, count - 1)
    return false
  })
}

function syntax(source, file) {
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
}

function visit(node, callback) {
  callback(node)
  node.forEachChild((child) => visit(child, callback))
}

function suppressedHookChecks(source) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.JSX, source)
  const directives = []
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (
      token !== ts.SyntaxKind.SingleLineCommentTrivia &&
      token !== ts.SyntaxKind.MultiLineCommentTrivia
    )
      continue
    const comment = scanner
      .getTokenText()
      .replace(/^\/\/|^\/\*|\*\/$/g, '')
      .trim()
    const disable = /^eslint-disable(?:-next-line|-line)?\b(.*)/.exec(comment)
    const targets = disable?.[1].split('--')[0].trim()
    if (disable && (!targets || targets.split(/[\s,]+/).includes('no-restricted-syntax'))) {
      directives.push(disable[0].split('--')[0].trim())
    } else if (
      /^eslint\s+.*(?:no-restricted-syntax|hook-args).*:\s*(?:\[\s*)?(?:0|['"](?:off|warn)['"])/.test(
        comment
      )
    ) {
      directives.push(comment)
    }
  }
  return directives
}

function alteredTests(source, file) {
  const names = new Set(['describe', 'it', 'test', 'suite'])
  const tree = syntax(source, file)
  visit(tree, (node) => {
    if (ts.isImportSpecifier(node) && names.has(node.propertyName?.text)) {
      names.add(node.name.text)
    }
  })

  const tests = []
  function runner(node) {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))
      return runner(node.expression)
    if (ts.isCallExpression(node)) return runner(node.expression)
    return ts.isIdentifier(node) && names.has(node.text)
  }
  visit(tree, (node) => {
    if (!ts.isCallExpression(node)) return
    const call = node.expression
    const method = ts.isPropertyAccessExpression(call)
      ? call.name.text
      : ts.isElementAccessExpression(call) && ts.isStringLiteral(call.argumentExpression)
        ? call.argumentExpression.text
        : undefined
    if ((method === 'skip' || method === 'only') && runner(call.expression)) {
      const arg = node.arguments[0]
      tests.push(method + ' ' + (arg && ts.isStringLiteralLike(arg) ? arg.text : ''))
    }
  })
  return tests
}

function numericValue(node) {
  if (ts.isParenthesizedExpression(node)) return numericValue(node.expression)
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AsteriskToken) {
    return numericValue(node.left) * numericValue(node.right)
  }
  return NaN
}

function bundleBudget(source) {
  const values = []
  visit(syntax(source, budgetFile), (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'BUDGET_KIB' &&
      node.initializer
    ) {
      values.push(numericValue(node.initializer))
    }
  })
  return values.length === 1 && Number.isSafeInteger(values[0]) && values[0] > 0 ? values[0] : NaN
}

export function policyViolations(file, before, after) {
  const issues = []
  if (scriptFile.test(file)) {
    for (const directive of newEntries(suppressedHookChecks(before), suppressedHookChecks(after))) {
      issues.push('New hook lint suppression: ' + directive)
    }
  }
  if (testFile.test(file)) {
    for (const modifier of newEntries(alteredTests(before, file), alteredTests(after, file))) {
      issues.push('New test modifier: ' + modifier.trim())
    }
  }
  if (file === budgetFile) {
    const previous = bundleBudget(before)
    const next = bundleBudget(after)
    if (!Number.isFinite(previous) || !Number.isFinite(next)) {
      issues.push(
        'BUDGET_KIB must be a positive integer constant or a product of integer constants.'
      )
    } else if (next > previous) {
      issues.push('Bundle budget increased from ' + previous + ' to ' + next + ' KiB.')
    }
  }
  return issues
}

function run(base, head) {
  const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  const diff = git(['diff', '--name-status', '--find-renames', '-z', base, head, '--']).split('\0')
  let index = 0
  while (diff[index]) {
    const kind = diff[index++][0]
    const oldFile = diff[index++]
    const file = kind === 'R' || kind === 'C' ? diff[index++] : oldFile
    if (!scriptFile.test(file) && oldFile !== budgetFile) continue
    const before = kind === 'A' ? '' : git(['show', base + ':' + oldFile])
    const after = kind === 'D' ? '' : git(['show', head + ':' + file])
    for (const issue of policyViolations(oldFile === budgetFile ? oldFile : file, before, after)) {
      console.error(file + ' ' + issue)
      process.exitCode = 1
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [, , base, head = 'HEAD'] = process.argv
  if (!base) throw new Error('Usage: pnpm check:diff-policy <base> [head]')
  run(base, head)
}
