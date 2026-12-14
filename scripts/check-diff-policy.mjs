import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

import { Linter } from 'eslint'
import ts from 'typescript'

import { isMain } from './is-main.mjs'

const testFile = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const scriptFile = /\.[cm]?[jt]sx?$/
const budgetFile = 'scripts/check-bundle.mjs'

function newEntries(before, after, key = (entry) => entry) {
  const prior = new Map()
  for (const entry of before) {
    const id = key(entry)
    prior.set(id, (prior.get(id) ?? 0) + 1)
  }
  return after.filter((entry) => {
    const id = key(entry)
    const count = prior.get(id)
    if (!count) return true
    prior.set(id, count - 1)
    return false
  })
}

function syntax(source, file) {
  const kind = /\.[cm]jsx$/.test(file)
    ? ts.ScriptKind.JSX
    : /\.[cm]tsx$/.test(file)
      ? ts.ScriptKind.TSX
      : undefined
  return ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind)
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

const linter = new Linter()

function configuresHookRule(comment) {
  // Use the inline parser from the pinned ESLint version without applying rules.
  linter.verify(comment, {}, { allowInlineConfig: false })
  const { configs } = linter.getSourceCode().applyInlineConfig()
  return configs.some(({ config }) => Object.keys(config.rules).some((rule) => hookRules.has(rule)))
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
      if (block && configuresHookRule(text)) directives.push(directive)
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
const runtimeModifiers = new Set(['skip', 'fixme', 'fail'])
const conditionalModifiers = new Set(['skipIf', 'runIf'])
const testModifiers = new Set([
  ...runtimeModifiers,
  ...conditionalModifiers,
  'only',
  'todo',
  'fails',
])
const testOptions = new Set(['skip', 'only', 'todo', 'fails'])
const suiteNames = new Set(['describe', 'suite'])
const callback = (node) =>
  node &&
  (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node))

function literalName(node) {
  return node &&
    (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))
    ? node.text
    : undefined
}

function propertyName(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text
  if (ts.isElementAccessExpression(node)) {
    const key = node.argumentExpression && ts.skipOuterExpressions(node.argumentExpression)
    if (key && ts.isStringLiteralLike(key)) return key.text
  }
}

const booleanOperators = new Set([
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.GreaterThanEqualsToken,
  ts.SyntaxKind.LessThanToken,
  ts.SyntaxKind.LessThanEqualsToken,
  ts.SyntaxKind.InKeyword,
  ts.SyntaxKind.InstanceOfKeyword,
])

function isBooleanExpression(node) {
  return (
    (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) ||
    (ts.isBinaryExpression(node) && booleanOperators.has(node.operatorToken.kind))
  )
}

function matchLexicalScopes(previous, next, comparison) {
  const priorByKey = Map.groupBy(previous?.children ?? [], (scope) => scope.key)
  const matches = new Map()
  for (const scope of next.children) {
    const prior = priorByKey.get(scope.key)?.shift()
    if (prior) matches.set(scope, prior)
  }

  // A title-only rename can keep its bindings if the callback has an
  // unambiguous counterpart under the same enclosing scope.
  const unmatched = [...priorByKey.values()].flat().filter((scope) => scope.fingerprint)
  if (unmatched.length) {
    const priorByBody = Map.groupBy(unmatched, (scope) => scope.fingerprint())
    const nextByBody = Map.groupBy(
      next.children.filter((scope) => !matches.has(scope) && scope.fingerprint),
      (scope) => scope.fingerprint()
    )
    for (const [body, candidates] of nextByBody) {
      const prior = priorByBody.get(body)
      if (prior?.length === 1 && candidates.length === 1) matches.set(candidates[0], prior[0])
    }
  }

  for (const scope of next.children) {
    const prior = matches.get(scope)
    scope.id = prior?.id ?? ++comparison.nextId
    matchLexicalScopes(prior, scope, comparison)
  }
}

function alteredTests(source, file, lexicalComparison) {
  // The checker resolves aliased imports. Without allowJs a JavaScript file
  // isn't in the program, and the host is asked for the file by its full path.
  const path = resolve(file)
  const tree = syntax(source, path)
  const options = {
    allowJs: true,
    allowNonTsExtensions: true,
    noLib: true,
    noResolve: true,
    types: [],
  }
  const host = ts.createCompilerHost(options)
  host.getSourceFile = (name) => (resolve(name) === path ? tree : undefined)
  const program = ts.createProgram([path], options, host)
  if (program.getSourceFile(path) !== tree) throw new Error(`Can't check ${file}`)
  const checker = program.getTypeChecker()

  // The global `undefined`, which has no declaration, or `void …`.
  const isUndefined = (node) =>
    ts.isVoidExpression(node) ||
    (ts.isIdentifier(node) &&
      node.text === 'undefined' &&
      !checker.getSymbolAtLocation(node)?.declarations?.length)

  function localValue(value) {
    const seen = new Set()
    while (value) {
      const node = ts.skipOuterExpressions(value)
      if (!ts.isIdentifier(node)) return node
      const symbol =
        ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : checker.getSymbolAtLocation(node)
      const declaration = symbol?.valueDeclaration
      if (!declaration || seen.has(declaration)) return node
      if (ts.isFunctionDeclaration(declaration)) return declaration
      if (
        !ts.isVariableDeclaration(declaration) ||
        !(declaration.parent.flags & ts.NodeFlags.Const)
      )
        return node
      seen.add(declaration)
      value = declaration.initializer
    }
  }

  function requiredTestPackage(initializer) {
    if (!initializer) return
    const call = ts.skipOuterExpressions(initializer)
    if (!ts.isCallExpression(call) || call.arguments.length !== 1) return
    const { expression } = call
    if (
      !ts.isIdentifier(expression) ||
      expression.text !== 'require' ||
      checker.getSymbolAtLocation(expression)?.declarations?.length
    )
      return
    const [specifier] = call.arguments
    if (ts.isStringLiteralLike(specifier)) {
      const { text: source } = specifier
      if (source === 'vitest' || source === '@playwright/test') return source
    }
  }

  function testBinding(node) {
    const declaration = checker.getSymbolAtLocation(node)?.declarations?.[0]
    if (declaration && ts.isImportSpecifier(declaration)) {
      const source = declaration.parent.parent.parent.moduleSpecifier.text
      return { name: (declaration.propertyName ?? declaration.name).text, source }
    }
    if (
      declaration &&
      ts.isBindingElement(declaration) &&
      ts.isObjectBindingPattern(declaration.parent) &&
      ts.isVariableDeclaration(declaration.parent.parent) &&
      declaration.parent.parent.parent.flags & ts.NodeFlags.Const
    ) {
      const source = requiredTestPackage(declaration.parent.parent.initializer)
      if (source) return { name: literalName(declaration.propertyName ?? declaration.name), source }
    }
    if (
      declaration &&
      ts.isVariableDeclaration(declaration) &&
      declaration.parent.flags & ts.NodeFlags.Const &&
      declaration.initializer
    ) {
      const value = ts.skipOuterExpressions(declaration.initializer)
      const name = propertyName(value)
      if (name) {
        const source = requiredTestPackage(value.expression)
        if (source) return { name, source }
      }
    }
    return { name: node.text }
  }

  // The outer call supplies the title, while a condition may be earlier in the chain.
  function modifiers(expression, entries) {
    const node = ts.skipOuterExpressions(expression)
    if (ts.isCallExpression(node)) {
      const name = propertyName(node.expression)
      if (conditionalModifiers.has(name)) entries.set(name, node.arguments[0])
      return modifiers(node.expression, entries)
    }
    if (ts.isTaggedTemplateExpression(node)) return modifiers(node.tag, entries)
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const name = propertyName(node)
      if (testModifiers.has(name) && !entries.has(name)) entries.set(name, undefined)
      const root = modifiers(node.expression, entries)
      if (root && suiteNames.has(name)) return { ...root, suite: true }
      return root
    }
    if (!ts.isIdentifier(node)) return undefined
    const binding = testBinding(node)
    const suite = suiteNames.has(binding.name)
    if (suite || binding.name === 'test' || binding.name === 'it') return { ...binding, suite }
  }

  const printer = ts.createPrinter({ removeComments: true })
  const expressionText = (node) =>
    printer.printNode(ts.EmitHint.Expression, ts.skipOuterExpressions(node), tree)
  const labelOf = (node) => {
    const value = localValue(node)
    if (value && ts.isStringLiteralLike(value)) return value.text
    if (node && !callback(value)) return expressionText(node)
    return ''
  }

  function optionWrites(object, entries) {
    const overrides = new Map()
    const active = new Set()
    const hasChainedModifier = (name) =>
      entries.has(name) || (name === 'skip' && (entries.has('skipIf') || entries.has('runIf')))

    const collect = (value) => {
      active.add(value)
      for (const option of value.properties) {
        if (ts.isSpreadAssignment(option)) {
          const spread = localValue(option.expression)
          if (spread && ts.isObjectLiteralExpression(spread) && !active.has(spread)) {
            collect(spread)
          } else {
            // An unknown spread can replace any option already present in this
            // call, or leave it. Keep both, so changing the earlier value still
            // changes what is recorded.
            for (const name of testOptions) {
              if (!overrides.has(name) && !hasChainedModifier(name)) continue
              const earlier = overrides.get(name)
              overrides.set(name, earlier === undefined ? option : [earlier, option].flat())
            }
          }
          continue
        }
        if (!ts.isPropertyAssignment(option) && !ts.isShorthandPropertyAssignment(option)) continue
        const { name } = option
        const key = ts.isComputedPropertyName(name)
          ? ts.skipOuterExpressions(name.expression)
          : name
        if (ts.isComputedPropertyName(name) && !ts.isStringLiteralLike(key)) continue
        const optionName = literalName(key)
        if (testOptions.has(optionName)) {
          const initializer = ts.isPropertyAssignment(option) ? option.initializer : name
          overrides.set(optionName, ts.skipOuterExpressions(initializer))
        }
      }
      active.delete(value)
    }
    collect(object)
    return overrides
  }

  const declarations = []
  const scopes = new Map()
  const calls = []
  visit(tree, (node) => {
    if (!ts.isCallExpression(node)) return
    const { parent } = node
    if (
      ((ts.isCallExpression(parent) ||
        ts.isPropertyAccessExpression(parent) ||
        ts.isElementAccessExpression(parent)) &&
        parent.expression === node) ||
      (ts.isTaggedTemplateExpression(parent) && parent.tag === node)
    )
      return

    const entries = new Map()
    const target = ts.skipOuterExpressions(node.expression)
    const root = modifiers(target, entries)
    if (!root) return
    const [first, second] = node.arguments
    const callee = propertyName(target)
    const standalone = conditionalModifiers.has(callee)
    const last = node.arguments.at(-1)
    const body = !standalone && localValue(last)
    const firstValue = localValue(first)
    const directModifier =
      runtimeModifiers.has(callee) &&
      (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) &&
      ts.isIdentifier(ts.skipOuterExpressions(target.expression))
    // A Playwright declaration takes the test body last. Runtime modifiers take
    // an optional predicate first, which can also be a function.
    const declaration =
      (callback(body) &&
        (root.suite ||
          (node.arguments.length > 1 &&
            (!callee || testModifiers.has(callee) || callee === 'each')))) ||
      (directModifier &&
        (node.arguments.length === 3 ||
          (node.arguments.length === 2 &&
            firstValue &&
            ts.isStringLiteralLike(firstValue) &&
            ts.isIdentifier(ts.skipOuterExpressions(second)))))
    const runtime = !declaration && !root.suite && root.source !== 'vitest' && directModifier
    const condition = first && ts.skipOuterExpressions(first)
    const runtimeCondition =
      runtime && condition && !(firstValue && ts.isStringLiteralLike(firstValue))
    if (standalone || runtimeCondition) entries.set(callee, condition)
    const label = standalone ? '' : labelOf(runtimeCondition ? second : first)

    // A chain modifier an option may replace, and the option's value.
    const overriddenBy = new Map()
    const optionEntries = []
    if (!runtime && !standalone && root.source !== '@playwright/test' && second) {
      const object = ts.skipOuterExpressions(second)
      if (ts.isObjectLiteralExpression(object)) {
        const overrides = optionWrites(object, entries)
        for (const [name, value] of overrides) {
          if (root.suite && entries.has(name)) continue
          // A list holds values that a spread may replace, so its value is unknown.
          const resolved = Array.isArray(value) ? undefined : (localValue(value) ?? value)
          if (resolved && isUndefined(resolved)) continue
          // Vitest leaves the chain in place when this option is undefined.
          // A defined skip also replaces the skip set by skipIf or runIf.
          const replaced = !root.suite && name === 'skip' ? [name, 'skipIf', 'runIf'] : [name]
          if (
            !resolved ||
            (resolved.kind !== ts.SyntaxKind.TrueKeyword &&
              resolved.kind !== ts.SyntaxKind.FalseKeyword &&
              !isBooleanExpression(resolved))
          ) {
            for (const modifier of replaced)
              if (entries.has(modifier)) overriddenBy.set(modifier, value)
            const canCompare = Array.isArray(value) && !replaced.some((key) => entries.has(key))
            optionEntries.push([name, value, undefined, canCompare])
            continue
          }
          for (const modifier of replaced.slice(1)) entries.delete(modifier)
          if (resolved.kind === ts.SyntaxKind.FalseKeyword) entries.delete(name)
          else entries.set(name, resolved.kind === ts.SyntaxKind.TrueKeyword ? undefined : value)
        }
      }
    }

    const recorded = [
      ...[...entries].map(([name, condition]) => [name, condition, overriddenBy.get(name)]),
      ...optionEntries,
    ]
    const call = { node, entries: recorded, label, standalone, runtime }
    calls.push(call)
    if (declaration && callback(body)) {
      call.scope = label || (root.suite ? '(anonymous suite)' : '(unnamed test)')
      declarations.push(call)
      const owners = scopes.get(body) ?? []
      owners.push(call)
      scopes.set(body, owners)
    }
  })

  function enclosingScopes(node) {
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (scopes.has(parent)) return scopes.get(parent)
    }
    return []
  }

  const scopeKeys = new Map()
  const siblings = new Map()
  function scopeKey(call, seen = new Set()) {
    if (scopeKeys.has(call)) return scopeKeys.get(call)
    if (seen.has(call)) return []
    seen.add(call)
    const parents = enclosingScopes(call.node).map((owner) => scopeKey(owner, seen))
    const group = JSON.stringify([parents, call.scope])
    const index = (siblings.get(group) ?? 0) + 1
    siblings.set(group, index)
    const key = [parents, call.scope, index]
    scopeKeys.set(call, key)
    return key
  }

  for (const call of declarations) scopeKey(call)

  // A printed expression can name a different local after resolving an alias.
  // Match lexical scopes across revisions before recording their bindings.
  const isLexicalScope = (node) =>
    ts.isFunctionLike(node) ||
    ts.isBlock(node) ||
    ts.isCatchClause(node) ||
    ts.isIterationStatement(node, false) ||
    ts.isCaseBlock(node)
  const lexicalRoot = { children: [], id: 0 }
  const lexicalScopes = new Map()
  const lexicalScope = (node) =>
    lexicalScopes.get(ts.findAncestor(node, isLexicalScope)) ?? lexicalRoot
  visit(tree, (scope) => {
    if (!isLexicalScope(scope)) return
    const { parent } = outerExpression(scope)
    const owners = scopes.get(scope)
    const owner = owners?.length === 1 && owners[0].node === parent ? owners[0] : undefined
    const name = literalName(
      scope.name ?? (ts.isVariableDeclaration(parent) ? parent.name : undefined)
    )
    // A helper suite's callback, as in describeSqlite('title', () => {}), is
    // named by its call's title, so one added ahead of it doesn't renumber it.
    const title =
      !owner && ts.isCallExpression(parent) && parent.arguments.length
        ? literalName(ts.skipOuterExpressions(parent.arguments[0]))
        : undefined
    const entry = {
      key: JSON.stringify([scope.kind, name, owner?.scope, title]),
      fingerprint:
        (owner || title !== undefined) &&
        (() => JSON.stringify([scope.kind, expressionText(scope)])),
      children: [],
    }
    lexicalScope(scope.parent).children.push(entry)
    lexicalScopes.set(scope, entry)
  })
  matchLexicalScopes(lexicalComparison.previous, lexicalRoot, lexicalComparison)
  lexicalComparison.previous = lexicalRoot

  const bindingsIn = (expression) => {
    const bindings = []
    visit(expression, (node) => {
      if (!ts.isIdentifier(node)) return
      const { parent } = node
      const symbol =
        ts.isShorthandPropertyAssignment(parent) && parent.name === node
          ? checker.getShorthandAssignmentValueSymbol(parent)
          : checker.getSymbolAtLocation(node)
      const declaration = symbol?.valueDeclaration
      if (declaration?.getSourceFile() === tree)
        bindings.push([node.text, declaration.kind, lexicalScope(declaration).id])
    })
    return bindings
  }

  const optionText = (value) =>
    Array.isArray(value)
      ? value.map(optionText).join(', ')
      : ts.isSpreadAssignment(value)
        ? '...' + expressionText(value.expression)
        : expressionText(value)
  const optionKey = (value) => {
    if (Array.isArray(value)) return value.map(optionKey)
    if (ts.isSpreadAssignment(value))
      return ['spread', expressionText(value.expression), bindingsIn(value.expression)]
    const candidate = localValue(value)
    if (
      candidate?.kind === ts.SyntaxKind.TrueKeyword ||
      candidate?.kind === ts.SyntaxKind.FalseKeyword
    )
      return ['boolean', candidate.kind]
    return [
      expressionText(value),
      bindingsIn(value),
      candidate && candidate !== value && ts.isExpression(candidate)
        ? [expressionText(candidate), bindingsIn(candidate)]
        : undefined,
    ]
  }

  return calls.flatMap((call) => {
    const { node, entries, label, standalone, runtime } = call
    const owner = enclosingScopes(node).map((call) => scopeKey(call))
    const { parent } = outerExpression(node)
    const binding =
      standalone && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)
        ? parent.name.text
        : ''
    const functions = []
    if (binding) {
      for (let scope = parent.parent; scope; scope = scope.parent) {
        if (!ts.isFunctionLike(scope)) continue
        const name = scope.name ?? (ts.isVariableDeclaration(scope.parent) && scope.parent.name)
        const label = literalName(name)
        if (label) functions.unshift(label)
      }
    }
    const location = runtime || standalone ? owner : undefined
    return entries.map(([name, condition, option, canCompare]) => {
      const text = condition ? optionText(condition) : ''
      const optionName = conditionalModifiers.has(name) ? 'skip' : name
      const spread = option && (Array.isArray(option) || ts.isSpreadAssignment(option))
      const unless = option
        ? spread
          ? `when ${optionName} is undefined after ${optionText(option)}`
          : `when ${optionText(option)} is undefined`
        : ''
      const resolvedText = Array.isArray(condition) ? optionKey(condition) : text
      const explicit =
        canCompare && !ts.isSpreadAssignment(condition[0]) ? localValue(condition[0]) : undefined
      const boolean =
        explicit?.kind === ts.SyntaxKind.TrueKeyword
          ? true
          : explicit?.kind === ts.SyntaxKind.FalseKeyword
            ? false
            : undefined
      const spreadKey =
        boolean === undefined
          ? undefined
          : JSON.stringify([
              name,
              label,
              scopeKeys.get(call) ?? owner,
              condition.slice(1).map(optionKey),
            ])
      return {
        key: JSON.stringify([
          name,
          label,
          resolvedText,
          location,
          functions,
          binding,
          spread ? optionKey(option) : unless,
        ]),
        boolean,
        spreadKey,
        message: [name, label, text && '(' + text + ')', unless].filter(Boolean).join(' '),
      }
    })
  })
}

function outerExpression(node) {
  let outer = node
  while (
    outer.parent &&
    ts.isExpression(outer.parent) &&
    ts.skipOuterExpressions(outer.parent) === node
  )
    outer = outer.parent
  return outer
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
    const lexicalComparison = { nextId: 0 }
    const previous = alteredTests(before, file, lexicalComparison)
    const next = alteredTests(after, file, lexicalComparison)
    const key = (entry) => entry.key
    const added = newEntries(previous, next, key)
    // Exact matches consume their original entries first. A removed enabling
    // value can then match a disabling value if the spreads and test agree.
    const weakened = newEntries(next, previous, key)
      .filter((entry) => entry.boolean === true)
      .map((entry) => ({ ...entry, boolean: false }))
    for (const modifier of newEntries(weakened, added, (entry) =>
      entry.boolean === false ? entry.spreadKey : undefined
    )) {
      issues.push('New test modifier: ' + modifier.message)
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
