import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'
import { beforeAll, expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))
const schemaPath = resolve(root, 'common/src/api/schema.ts')
const workerRoutes = 'backend/api/src/worker-routes/'

const sinks = {
  'backend/shared/src/supabase/users.ts': new Set([
    'bulkIncrementBalancesQuery',
    'bulkIncrementBalances',
    'incrementBalance',
  ]),
  'backend/shared/src/txn/run-txn.ts': new Set([
    'runTxn',
    'runTxnFromBank',
    'runTxns',
    'insertTxn',
    'insertTxnQuery',
    'insertTxns',
  ]),
}

// The endpoints that reach each of these helpers, as the walk below finds
// them. They prepare writes across module or function boundaries, so a new
// caller changes the set and fails the test until it has been audited and
// listed here.
const endpointOwners = {
  'backend/api/src/add-liquidity.ts:addContractLiquidity': ['market/:contractId/add-liquidity'],
  'backend/api/src/create-answer-cpmm.ts:createAnswerCpmmMain': ['market/:contractId/answer'],
  'backend/api/src/create-market.ts:createMarketHelper': ['market'],
  'backend/api/src/place-bet.ts:executeBetResults': [
    'bet',
    'multi-bet',
    'market/:contractId/sell',
    'multi-sell',
  ],
  'backend/api/src/rebalance-position.ts:rebalanceInTransaction': ['market/:contractId/rebalance'],
  'backend/api/src/repay-loan.ts:planRepayment': ['repay-loan'],
  'backend/api/src/unresolve.ts:undoResolution': ['unresolve'],
  'backend/shared/src/remove-contract-liquidity.ts:removeContractLiquidityInTx': [
    'market/:contractId/remove-liquidity',
  ],
  'backend/shared/src/resolve-market-helpers.ts:resolveMarketHelper': [
    'market/:contractId/resolve',
    'super-ban-user',
  ],
  'backend/shared/src/resolve-market-helpers.ts:getPayUsersQueries': [
    'market/:contractId/resolve',
    'super-ban-user',
  ],
  'backend/shared/src/txn/run-bounty-txn.ts:runAddBountyTxn': ['market/:contractId/add-bounty'],
  'backend/shared/src/txn/run-bounty-txn.ts:runCancelBountyTxn': ['cancel-bounty'],
}

const sinkImplementations = new Set([
  'backend/shared/src/supabase/users.ts:incrementBalance',
  'backend/shared/src/supabase/users.ts:bulkIncrementBalances',
  'backend/shared/src/txn/run-txn.ts:runTxn',
  'backend/shared/src/txn/run-txn.ts:runTxns',
  'backend/shared/src/txn/run-txn.ts:runTxnFromBank',
  'backend/shared/src/txn/run-txn.ts:insertTxn',
])

const normalize = (path) => relative(root, path).split(sep).join('/')
const identifierText = (name) =>
  name && (ts.isIdentifier(name) || ts.isStringLiteral(name)) ? name.text : undefined

function variable(source, name) {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (identifierText(declaration.name) === name) return declaration
    }
  }
  throw new Error(`Can't find ${name} in ${source.fileName}`)
}

function declaredPolicies(source, isCallable = isInlineCallback) {
  // The API object is assigned to a shape check and wrapped with "as const".
  const assignment = variable(source, 'API').initializer.expression
  const endpoints = assignment.right.expression.properties
  const policies = new Map()
  for (const endpoint of endpoints) {
    const field = endpoint.initializer.properties.find(
      (field) => identifierText(field.name) === 'coordinated'
    )
    if (!field) continue
    const value = field.initializer && ts.skipOuterExpressions(field.initializer)
    const kind =
      value?.kind === ts.SyntaxKind.TrueKeyword
        ? 'always'
        : value && isCallable(value)
          ? 'conditional'
          : 'invalid'
    policies.set(identifierText(endpoint.name), kind)
  }
  return policies
}

function resolved(checker, symbol) {
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
}

function isValueReference(node) {
  return (
    ts.isIdentifier(node) ||
    ts.isPropertyAccessExpression(node) ||
    (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression))
  )
}

function aliasInitializer(node) {
  if (
    !node ||
    !ts.isVariableDeclaration(node) ||
    !ts.isIdentifier(node.name) ||
    !(node.parent.flags & ts.NodeFlags.Const) ||
    !node.initializer
  )
    return undefined
  const value = ts.skipOuterExpressions(node.initializer)
  return isValueReference(value) ? value : undefined
}

function valueSymbol(checker, expression) {
  const seen = new Set()
  while (expression) {
    const node = ts.skipOuterExpressions(expression)
    const target = ts.isPropertyAccessExpression(node)
      ? node.name
      : ts.isElementAccessExpression(node)
        ? node.argumentExpression
        : node
    const symbol = resolved(
      checker,
      ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(target)
    )
    if (!symbol || seen.has(symbol)) return undefined
    const alias = aliasInitializer(symbol.valueDeclaration)
    if (!alias) return symbol
    seen.add(symbol)
    expression = alias
  }
}

function handlerMaps(sources) {
  const maps = []
  for (const source of sources) {
    if (!normalize(source.fileName).startsWith(workerRoutes)) continue
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue
      for (const entry of statement.declarationList.declarations) {
        if (!identifierText(entry.name)?.endsWith('Handlers') || !entry.initializer) continue
        const value = ts.skipOuterExpressions(entry.initializer)
        if (ts.isObjectLiteralExpression(value)) maps.push(value)
      }
    }
  }
  return maps
}

function registeredHandlers(maps, checker) {
  const handlers = new Map()
  for (const map of maps) {
    for (const property of map.properties) {
      const value = ts.isShorthandPropertyAssignment(property)
        ? property.name
        : property.initializer && ts.skipOuterExpressions(property.initializer)
      const symbol = value && isValueReference(value) && valueSymbol(checker, value)
      const route = identifierText(property.name)
      if (symbol && route) handlers.set(symbol, [...(handlers.get(symbol) ?? []), route])
    }
  }
  return handlers
}

const isInlineCallback = (node) => ts.isArrowFunction(node) || ts.isFunctionExpression(node)

function owningDeclaration(node, wrapsCallback) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isFunctionDeclaration(parent) && parent.name) return parent
    if (!ts.isVariableDeclaration(parent) || !ts.isIdentifier(parent.name) || !parent.initializer)
      continue
    const value = ts.skipOuterExpressions(parent.initializer)
    if (isInlineCallback(value) && contains(value, node)) return parent
    if (ts.isCallExpression(value) && wrapsCallback(value.expression) && value.arguments[1]) {
      const callback = ts.skipOuterExpressions(value.arguments[1])
      if (isInlineCallback(callback) && contains(callback, node)) return parent
    }
  }
}

function contains(parent, node) {
  return parent.pos <= node.pos && node.end <= parent.end
}

// Whether an identifier names something rather than referring to it.
function isDeclarationName(node) {
  const parent = node.parent
  return (
    !!parent &&
    !ts.isQualifiedName(parent) &&
    !ts.isShorthandPropertyAssignment(parent) &&
    'name' in parent &&
    parent.name === node
  )
}

function isImportOrExport(node) {
  const parent = node.parent
  return (
    ts.isImportSpecifier(parent) ||
    ts.isImportClause(parent) ||
    ts.isNamespaceImport(parent) ||
    ts.isImportEqualsDeclaration(parent) ||
    ts.isExportSpecifier(parent)
  )
}

function inType(node) {
  for (let parent = node.parent; parent && !ts.isSourceFile(parent); parent = parent.parent) {
    if (ts.isTypeNode(parent)) return true
  }
  return false
}

function handlerEntry(node, maps) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (!maps.has(parent.parent)) continue
    const route = identifierText(parent.name)
    if (!route) return undefined
    if (ts.isMethodDeclaration(parent)) return { route }
    const initializer = ts.isShorthandPropertyAssignment(parent)
      ? parent.name
      : parent.initializer && ts.skipOuterExpressions(parent.initializer)
    if (initializer === node && isValueReference(node)) return { whole: true }
    if (initializer && isInlineCallback(initializer) && contains(initializer, node))
      return { route }
    return { registration: true }
  }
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

const continuationNames = new Set(['continue', 'postCommit'])

// The part of a node that runs after commit, if it has one: the callback given
// to afterCommand, or a `continue` or `postCommit` member wherever its object
// goes (returned, held in a variable, one branch of a conditional) or assigned
// later. A use anywhere inside counts, even an eager call there, so that it
// gets audited.
function deferredPart(node, afterCommandCall) {
  if (ts.isCallExpression(node) && afterCommandCall(node.expression)) return node.arguments[0]
  if (
    (ts.isPropertyAssignment(node) ||
      ts.isShorthandPropertyAssignment(node) ||
      ts.isMethodDeclaration(node)) &&
    ts.isObjectLiteralExpression(node.parent) &&
    continuationNames.has(identifierText(node.name))
  )
    return node
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const target = ts.skipOuterExpressions(node.left)
    const name = ts.isPropertyAccessExpression(target)
      ? target.name.text
      : ts.isElementAccessExpression(target) && ts.isStringLiteralLike(target.argumentExpression)
        ? target.argumentExpression.text
        : undefined
    if (continuationNames.has(name)) return node.right
  }
}

function deferredUse(node, afterCommandCall) {
  for (let child = node.parent; child; child = child.parent) {
    const part = deferredPart(child, afterCommandCall)
    if (part && contains(part, node)) return true
  }
  return false
}

function analyzeCoordination(files = {}) {
  const configPath = join(root, 'worker/tsconfig.json')
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile)
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, join(root, 'worker'))
  const directories = ['backend/api/src', 'backend/shared/src', 'backend/scheduler/src', 'worker']
  const roots = directories.flatMap((dir) =>
    ts.sys.readDirectory(join(root, dir), ['.ts'], ['**/*.test.ts', '**/test/**', '**/*.d.ts'])
  )
  const virtualSources = new Map(
    Object.entries(files).map(([path, contents]) => [resolve(root, path), contents])
  )
  const host = ts.createCompilerHost(options)
  // Fixture files exist only here, so module resolution has to find them too.
  const fileExists = host.fileExists.bind(host)
  host.fileExists = (fileName) => virtualSources.has(fileName) || fileExists(fileName)
  const readFile = host.readFile.bind(host)
  host.readFile = (fileName) => virtualSources.get(fileName) ?? readFile(fileName)
  const getSourceFile = host.getSourceFile.bind(host)
  host.getSourceFile = (fileName, languageVersion, ...args) => {
    const contents = virtualSources.get(fileName)
    return contents === undefined
      ? getSourceFile(fileName, languageVersion, ...args)
      : ts.createSourceFile(fileName, contents, languageVersion, true)
  }
  const program = ts.createProgram([...roots, ...virtualSources.keys()], options, host)
  const allSources = [...roots, ...virtualSources.keys()].map((file) => program.getSourceFile(file))
  const checker = program.getTypeChecker()
  const policies = declaredPolicies(
    program.getSourceFile(schemaPath),
    (value) => checker.getTypeAtLocation(value).getCallSignatures().length > 0
  )

  const coordinated = new Set(
    [...policies].filter(([, kind]) => kind !== 'invalid').map(([route]) => route)
  )
  const coordinator = program.getSourceFile(join(root, 'backend/api/src/coordinator.ts'))
  const commands = new Set(
    variable(coordinator, 'SHARED_COMMANDS').initializer.elements.map((element) =>
      valueSymbol(checker, element)
    )
  )
  const commandFunction = (name) => {
    const source = program.getSourceFile(join(root, 'backend/shared/src/coordinator/commands.ts'))
    const declaration = source.statements.find(
      (node) => ts.isFunctionDeclaration(node) && node.name?.text === name
    )
    return checker.getSymbolAtLocation(declaration.name)
  }
  const rateLimit = program.getSourceFile(join(root, 'backend/api/src/helpers/rate-limit.ts'))
  const callbackWrappers = new Set([
    commandFunction('command'),
    checker.getSymbolAtLocation(variable(rateLimit, 'onlyUsersWhoCanPerformAction').name),
  ])
  const afterCommandSymbol = commandFunction('afterCommand')
  const wrapsCallback = (node) => callbackWrappers.has(valueSymbol(checker, node))
  const afterCommandCall = (node) => valueSymbol(checker, node) === afterCommandSymbol
  const symbolOf = (declaration) => checker.getSymbolAtLocation(declaration.name)
  const where = (node) => {
    const source = node.getSourceFile()
    return `${normalize(source.fileName)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
  }

  // Analyze the program as it is, or with some of its files (a fixture) left
  // out. Both share one compiled program.
  return function check(include = () => true) {
    const sources = allSources.filter((source) => include(normalize(source.fileName)))
    const maps = new Set(handlerMaps(sources))
    const handlers = registeredHandlers(maps, checker)
    const references = new Map()
    const violations = []
    let found = 0

    for (const source of sources) {
      const visit = (node) => {
        if (
          isValueReference(node) &&
          !isDeclarationName(node) &&
          !isImportOrExport(node) &&
          !inType(node)
        ) {
          const outer = outerExpression(node)
          if (aliasInitializer(outer.parent) !== node) {
            const symbol = valueSymbol(checker, node)
            if (symbol) {
              if (!references.has(symbol)) references.set(symbol, [])
              references.get(symbol).push(node)
            }
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }

    // Classify the reference at the point where its value is used. Eager
    // arguments during registration and post-commit callbacks have no lock.
    const contextOf = (node) => {
      const entry = handlerEntry(node, maps)
      if (entry?.whole || entry?.registration) return entry
      if (deferredUse(node, afterCommandCall)) return { deferred: true }
      const owner = owningDeclaration(node, wrapsCallback)
      return owner ? { owner } : { route: entry?.route }
    }

    // The routes and shared commands from which a function can run, and the
    // uses the walk couldn't follow.
    const reach = (symbol) => {
      const result = { routes: new Set(), command: false, unaudited: [] }
      const seen = new Set()
      const walk = (current) => {
        if (seen.has(current)) return
        seen.add(current)
        if (commands.has(current)) {
          result.command = true
          return
        }
        for (const route of handlers.get(current) ?? []) result.routes.add(route)
        for (const node of references.get(current) ?? []) {
          const { whole, registration, deferred, route, owner } = contextOf(node)
          if (whole) continue
          if (deferred) result.unaudited.push(`${where(node)} uses ${current.name} after commit`)
          else if (registration)
            result.unaudited.push(`${where(node)} uses ${current.name} while registering a handler`)
          else if (route) result.routes.add(route)
          else if (owner) walk(symbolOf(owner))
          else result.unaudited.push(`${where(node)} uses ${current.name} outside a function`)
        }
      }
      walk(symbol)
      return result
    }

    for (const [symbol, nodes] of references) {
      if (
        !symbol.declarations?.some((declaration) =>
          sinks[normalize(declaration.getSourceFile().fileName)]?.has(symbol.name)
        )
      )
        continue
      for (const node of nodes) {
        const call = `${where(node)} ${symbol.name}`
        const { registration, deferred, route, owner } = contextOf(node)
        const outer = outerExpression(node)
        if (!ts.isCallExpression(outer.parent) || outer.parent.expression !== outer) {
          violations.push(`${call} is referenced without a traceable call`)
          continue
        }
        found++
        const file = normalize(node.getSourceFile().fileName)
        if (deferred) {
          violations.push(`${call} runs after commit`)
        } else if (registration) {
          violations.push(`${call} is evaluated while registering a handler`)
        } else if (owner && sinkImplementations.has(`${file}:${owner.name.text}`)) {
          // A sink built from other sinks: its own callers are checked.
        } else if (route) {
          if (!coordinated.has(route))
            violations.push(`${call} is reachable from ${route}, which is not coordinated`)
        } else if (!owner) {
          violations.push(`${call} is called outside a function`)
        } else {
          const { routes, command, unaudited } = reach(symbolOf(owner))
          for (const route of [...routes].sort())
            if (!coordinated.has(route))
              violations.push(`${call} is reachable from ${route}, which is not coordinated`)
          for (const use of unaudited) violations.push(`${call}: ${use}`)
          if (!routes.size && !command && !unaudited.length)
            violations.push(`${call} is outside a coordinated endpoint or command`)
        }
      }
    }

    const helperRoutes = (key) => {
      const [path, name] = key.split(':')
      const declaration = [
        ...program
          .getSourceFile(resolve(root, path))
          .statements.flatMap((statement) =>
            ts.isFunctionDeclaration(statement)
              ? [statement]
              : ts.isVariableStatement(statement)
                ? statement.declarationList.declarations
                : []
          ),
      ].find((candidate) => identifierText(candidate.name) === name)
      if (!declaration) throw new Error(`Can't find ${key}`)
      return [...reach(symbolOf(declaration)).routes].sort()
    }

    return { policies, found, violations: violations.sort(), helperRoutes }
  }
}

// The coordinated endpoints. Some, such as bet/cancel/:betId, never write a
// balance themselves, so the walk can't notice their `coordinated` going: this
// list is a deliberate second copy, and changing coordination means editing it.
const coordinatedEndpoints = [
  'admin-grant-mana',
  'bet',
  'bet/cancel/:betId',
  'cancel-bounty',
  'cast-poll-vote',
  'claim-free-loan',
  'claimmanalink',
  'delete-market',
  'managram',
  'market',
  'market/:contractId/add-bounty',
  'market/:contractId/add-liquidity',
  'market/:contractId/answer',
  'market/:contractId/award-bounty',
  'market/:contractId/rebalance',
  'market/:contractId/remove-liquidity',
  'market/:contractId/resolve',
  'market/:contractId/sell',
  'market/:contractId/update',
  'multi-bet',
  'multi-sell',
  'repay-loan',
  'super-ban-user',
  'unresolve',
]

const fixturePath = `${workerRoutes}coordination-fixture.ts`
const barrelPath = 'backend/api/src/coordination-fixture-barrel.ts'
const routeFixture = `import { runTxn as transferMana } from 'shared/txn/run-txn'
    import * as transactions from 'shared/txn/run-txn'
    import { afterCommand } from 'shared/coordinator/commands'
    import { transfer } from 'shared/txn/transfer'
    import * as betting from 'api/place-bet'
    import { executeBetResults } from 'api/place-bet'
    import { placeBets as placeRenamed } from 'api/coordination-fixture-barrel'
    const factory = (result: unknown) => () => result
    const approved = () => transactions.runTxn()
    const unapproved = () => transferMana()
    const placeThroughComment = () => executeBetResults()
    const placeThroughRenames = () => placeRenamed()
    const placeThroughBrackets = () => betting['executeBetResults']()
    const viaAlias = () => {
      const first = transferMana
      const second = first
      return second()
    }
    const postCommit = () => {
      const writeLater = () => transferMana()
      afterCommand(() => transferMana())
      afterCommand(() => transfer())
      afterCommand(Math.random() > 0.5 ? () => transferMana() : async () => {})
      return { result: {}, continue: writeLater }
    }
    export const fixtureHandlers = {
      'admin-grant-mana': approved,
      'cast-poll-vote': postCommit,
      'cancel-bounty': factory(transferMana()),
      'delete-market': () => ({ result: {}, continue: () => transferMana() }),
      'unresolve': () => ({ result: {}, continue() { return transferMana() } }),
      'claim-free-loan': (p: { x: boolean }) =>
        p.x ? { result: {}, continue: async () => { await transferMana() } } : { result: {} },
      claimmanalink: () => {
        const out = { result: {}, continue: () => transferMana() }
        return out
      },
      'repay-loan': (p: { x: boolean }) => ({
        result: {},
        continue: p.x ? () => transferMana() : async () => {},
      }),
      managram: () => {
        const out: { result: {}; continue?: () => unknown } = { result: {} }
        out.continue = () => transferMana()
        return out
      },
      me: unapproved,
      comment: placeThroughComment,
      'fixture-renamed': placeThroughRenames,
      'fixture-brackets': placeThroughBrackets,
      'fixture-alias': viaAlias,
      'fixture-inline': () => executeBetResults(),
      'fixture-inline-write': () => transferMana(),
    }`
let actual
let withFixture
beforeAll(() => {
  const check = analyzeCoordination({
    [barrelPath]: `export { executeBetResults as placeBets } from './place-bet'`,
    [fixturePath]: routeFixture,
  })
  actual = check((file) => !file.includes('coordination-fixture'))
  withFixture = check()
}, 60_000)

it('keeps known balance and ledger writes under declared coordination', () => {
  expect(actual.found).toBeGreaterThan(20)
  expect(actual.violations).toEqual([])
})

it('pins the coordinated endpoints', () => {
  const conditional = new Set(['bet', 'market/:contractId/update'])
  expect([...actual.policies].sort(([a], [b]) => (a < b ? -1 : 1))).toEqual(
    coordinatedEndpoints.map((route) => [route, conditional.has(route) ? 'conditional' : 'always'])
  )
})

it('lists every endpoint that reaches a write helper', () => {
  for (const [key, routes] of Object.entries(endpointOwners)) {
    expect({ [key]: actual.helperRoutes(key) }).toEqual({ [key]: [...routes].sort() })
  }
})

it('does not count a coordination declaration with a disabled value as a policy', () => {
  const source = ts.createSourceFile(
    'schema.ts',
    `export const API = (check = {
      'bet/cancel/:betId': { coordinated: undefined },
      invalid: { coordinated: false },
      valid: { coordinated: true },
    } as const)`,
    ts.ScriptTarget.Latest,
    true
  )
  expect([...declaredPolicies(source)]).toEqual([
    ['bet/cancel/:betId', 'invalid'],
    ['invalid', 'invalid'],
    ['valid', 'always'],
  ])
})

it('reports uncoordinated writes, direct, aliased, inline or through a helper', () => {
  const added = withFixture.violations.filter((entry) => !actual.violations.includes(entry))
  const direct = added.filter((entry) => entry.startsWith(fixturePath))
  expect(direct).toHaveLength(13)
  for (const result of [
    'runTxn is reachable from me, which is not coordinated',
    'runTxn is reachable from fixture-alias, which is not coordinated',
    'runTxn is reachable from fixture-inline-write, which is not coordinated',
    'runTxn is evaluated while registering a handler',
    'runTxn runs after commit',
  ]) {
    expect(direct.some((entry) => entry.endsWith(result))).toBe(true)
  }
  // afterCommand twice, then the continuations of delete-market, unresolve,
  // claim-free-loan, claimmanalink, repay-loan and managram.
  expect(direct.filter((entry) => entry.endsWith('runTxn runs after commit'))).toHaveLength(8)
  expect(direct.some((entry) => /runTxn: .* uses writeLater after commit$/.test(entry))).toBe(true)
  const throughHelper = added.filter((entry) => !entry.startsWith(fixturePath))
  for (const route of ['comment', 'fixture-renamed', 'fixture-brackets', 'fixture-inline']) {
    expect(throughHelper.some((entry) => entry.includes(` from ${route}, `))).toBe(true)
  }
  for (const entry of throughHelper)
    expect(entry).toMatch(
      /is reachable from (comment|fixture-renamed|fixture-brackets|fixture-inline), which/
    )
})
