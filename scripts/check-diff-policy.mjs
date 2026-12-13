import { execFileSync } from 'node:child_process'

import ts from 'typescript'

import { isMain } from './is-main.mjs'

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

// Every comment in the file, in order. A bare scanner can't tell where a
// template's `${…}` ends or a regex literal starts, so it read what followed as
// code and missed the comments in it: take them from the trivia before each of
// the parsed file's tokens instead. JSX text isn't trivia, so a `//` in it is
// text, as it is to ESLint.
function comments(source, file) {
  const tree = syntax(source, file)
  const found = new Map()
  const collect = (ranges) => {
    for (const { pos, end } of ranges ?? []) found.set(pos, source.slice(pos, end))
  }
  const walk = (node) => {
    if (ts.isJSDoc(node)) return
    const children = node.getChildren(tree)
    if (children.length) {
      for (const child of children) walk(child)
      return
    }
    if (ts.isJsxText(node)) return
    collect(ts.getLeadingCommentRanges(source, node.getFullStart()))
    collect(ts.getTrailingCommentRanges(source, node.getFullStart()))
  }
  walk(tree)
  return [...found.entries()].sort(([a], [b]) => a - b).map(([, text]) => text)
}

function suppressedHookChecks(source, file) {
  const directives = []
  for (const text of comments(source, file)) {
    const comment = text.replace(/^\/\/|^\/\*|\*\/$/g, '').trim()
    const disable = /^eslint-disable(?:-next-line|-line)?\b(.*)/.exec(comment)
    const targets = disable?.[1].split('--')[0].trim()
    if (disable && (!targets || targets.split(/[\s,]+/).includes('no-restricted-syntax'))) {
      directives.push(disable[0].split('--')[0].trim())
    } else if (/^eslint\s[\s\S]*\b(?:no-restricted-syntax|hook-args)['"]?\s*:/.test(comment)) {
      // Any setting turns the hook check off: a severity of off or 0 does, and
      // so do new options, which replace its selectors.
      directives.push(comment)
    }
  }
  return directives
}

// Each skips a test, runs it only some of the time, focuses a run on it, or
// passes it when it fails: Vitest's skip, only, skipIf, runIf, todo and fails,
// Playwright's skip, only, fixme and fail.
const testModifiers = new Set(['skip', 'only', 'skipIf', 'runIf', 'todo', 'fixme', 'fail', 'fails'])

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
    if (testModifiers.has(method) && runner(call.expression)) {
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
    for (const directive of newEntries(
      suppressedHookChecks(before, file),
      suppressedHookChecks(after, file)
    )) {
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

if (isMain(import.meta.url)) {
  const [, , base, head = 'HEAD'] = process.argv
  if (!base) throw new Error('Usage: pnpm check:diff-policy <base> [head]')
  run(base, head)
}
