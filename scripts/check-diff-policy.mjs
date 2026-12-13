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

const hookRules = new Set(['no-restricted-syntax', 'hook-args'])

// ESLint's config values can contain strings, arrays and objects. Only a name
// before a top-level colon can configure a rule. ESLint also accepts the whole
// configuration in one pair of braces, `{ "rule": 0 }`: there the top level is
// inside them.
function configuresHookRule(value) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, value)
  let depth = 0
  let top
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    top ??= token === ts.SyntaxKind.OpenBraceToken ? 1 : 0
    if (
      token === ts.SyntaxKind.OpenBracketToken ||
      token === ts.SyntaxKind.OpenBraceToken ||
      token === ts.SyntaxKind.OpenParenToken
    ) {
      depth++
    } else if (
      token === ts.SyntaxKind.CloseBracketToken ||
      token === ts.SyntaxKind.CloseBraceToken ||
      token === ts.SyntaxKind.CloseParenToken
    ) {
      depth--
    } else if (depth === top && token === ts.SyntaxKind.ColonToken) {
      const key = /(?:"([^"]+)"|'([^']+)'|([\w@/-]+))\s*$/.exec(
        value.slice(0, scanner.getTokenPos())
      )
      if (key && hookRules.has(key[1] ?? key[2] ?? key[3])) return true
    }
  }
  return false
}

function suppressedHookChecks(source, file) {
  const directives = []
  for (const text of comments(source, file)) {
    const block = text.startsWith('/*')
    const comment = text.slice(2, block ? -2 : undefined)
    const directive = comment.split(/\s-{2,}\s/u, 1)[0].trim()
    const match = /^(eslint(?:-disable(?:-next-line|-line)?)?)(?:\s+([\s\S]*))?$/.exec(directive)
    if (!match) continue
    const [, name, value = ''] = match
    if (name === 'eslint') {
      if (block && configuresHookRule(value)) directives.push(directive)
      continue
    }
    if (
      (!block && name === 'eslint-disable') ||
      (name === 'eslint-disable-line' && /[\r\n]/.test(comment))
    ) {
      continue
    }
    const rules = value
      .split(',')
      .map((rule) => rule.trim().replace(/^(['"])([\s\S]*)\1$/, '$2'))
      .filter(Boolean)
    if (!rules.length || rules.some((rule) => hookRules.has(rule))) directives.push(directive)
  }
  return directives
}

// Vitest and Playwright declarative modifiers and the corresponding Vitest options.
const testModifiers = new Set(['skip', 'only', 'skipIf', 'runIf', 'todo', 'fixme', 'fail', 'fails'])
const testOptions = new Set(['skip', 'only', 'todo', 'fails'])

function propertyName(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
    return node.argumentExpression.text
}

function alteredTests(source, file) {
  const names = new Set(['describe', 'it', 'test', 'suite'])
  const tree = syntax(source, file)
  visit(tree, (node) => {
    if (ts.isImportSpecifier(node) && names.has(node.propertyName?.text)) {
      names.add(node.name.text)
    }
  })

  // The outer call supplies the title, while a conditional may be called
  // earlier in the chain, before a parameterized test is declared.
  function modifiers(expression, entries) {
    if (ts.isCallExpression(expression)) {
      const name = propertyName(expression.expression)
      if (name === 'skipIf' || name === 'runIf') {
        entries.set(name, expression.arguments[0])
        return modifiers(expression.expression.expression, entries)
      }
      return modifiers(expression.expression, entries)
    }
    if (ts.isTaggedTemplateExpression(expression)) return modifiers(expression.tag, entries)
    if (ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression)) {
      const name = propertyName(expression)
      if (testModifiers.has(name) && !entries.has(name)) entries.set(name, undefined)
      return modifiers(expression.expression, entries)
    }
    return ts.isIdentifier(expression) && names.has(expression.text)
  }

  const printer = ts.createPrinter({ removeComments: true })
  const expressionText = (node) => printer.printNode(ts.EmitHint.Expression, node, tree)
  const tests = []
  visit(tree, (node) => {
    if (!ts.isCallExpression(node)) return
    const parent = node.parent
    if (
      ((ts.isCallExpression(parent) ||
        ts.isPropertyAccessExpression(parent) ||
        ts.isElementAccessExpression(parent)) &&
        parent.expression === node) ||
      (ts.isTaggedTemplateExpression(parent) && parent.tag === node)
    )
      return

    const entries = new Map()
    if (!modifiers(node.expression, entries)) return
    // Playwright's test.skip(condition, description) and test.fixme(condition),
    // and an aliased it.skipIf(condition), take a condition where a title goes.
    const [first, second] = node.arguments
    const titled = !first || ts.isStringLiteralLike(first)
    const callee = propertyName(node.expression)
    if (!titled && testModifiers.has(callee)) entries.set(callee, first)
    const title = titled ? first : second
    const label = title && ts.isStringLiteralLike(title) ? title.text : ''
    for (const arg of node.arguments.slice(1)) {
      if (!ts.isObjectLiteralExpression(arg)) continue
      for (const option of arg.properties) {
        if (!ts.isPropertyAssignment(option) && !ts.isShorthandPropertyAssignment(option)) continue
        const { name } = option
        if (!(ts.isIdentifier(name) || ts.isStringLiteralLike(name)) || !testOptions.has(name.text))
          continue
        // `false` never applies the option and `true` always does; any other
        // value is its condition.
        const value = ts.isPropertyAssignment(option) ? option.initializer : name
        if (value.kind === ts.SyntaxKind.FalseKeyword) continue
        if (!entries.has(name.text))
          entries.set(name.text, value.kind === ts.SyntaxKind.TrueKeyword ? undefined : value)
      }
    }
    for (const [name, condition] of entries) {
      tests.push(
        [name, label, condition && '(' + expressionText(condition) + ')'].filter(Boolean).join(' ')
      )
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
