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

function declaredPolicies(source) {
  // The API object is assigned to a shape check and wrapped with "as const".
  const assignment = variable(source, 'API').initializer.expression
  const endpoints = assignment.right.expression.properties
  return new Set(
    endpoints
      .filter((endpoint) =>
        endpoint.initializer.properties.some(
          (field) => identifierText(field.name) === 'coordinated'
        )
      )
      .map((endpoint) => identifierText(endpoint.name))
  )
}

function resolved(checker, symbol) {
  return symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
}

function registeredHandlers(sources, checker) {
  const handlers = new Map()
  for (const source of sources) {
    if (!normalize(source.fileName).startsWith(workerRoutes)) continue
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue
      for (const entry of statement.declarationList.declarations) {
        if (!identifierText(entry.name)?.endsWith('Handlers')) continue
        for (const property of entry.initializer?.properties ?? []) {
          const symbol = ts.isShorthandPropertyAssignment(property)
            ? checker.getShorthandAssignmentValueSymbol(property)
            : property.initializer && checker.getSymbolAtLocation(property.initializer)
          const handler = resolved(checker, symbol)
          if (!handler) continue
          const route = identifierText(property.name)
          handlers.set(handler, [...(handlers.get(handler) ?? []), route])
        }
      }
    }
  }
  return handlers
}

function isFunctionInitializer(node) {
  return (
    node &&
    (ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node) ||
      (ts.isCallExpression(node) && node.arguments.some(isFunctionInitializer)))
  )
}

function owningDeclarations(call) {
  const owners = []
  for (let node = call.parent; node; node = node.parent) {
    if (
      (ts.isFunctionDeclaration(node) ||
        (ts.isVariableDeclaration(node) && isFunctionInitializer(node.initializer))) &&
      node.name &&
      ts.isIdentifier(node.name)
    ) {
      owners.push(node)
    }
  }
  return owners
}

// Whether an identifier names something rather than referring to it.
function isDeclarationName(node) {
  const parent = node.parent
  return (
    !!parent &&
    !ts.isPropertyAccessExpression(parent) &&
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

// The route of the worker-routes handler-map entry around a node, and whether
// the node is the entry's whole value, which registeredHandlers records. A use
// inside an inline handler, such as `route: () => helper()`, isn't recorded.
function handlerEntry(node, file) {
  if (!file.startsWith(workerRoutes)) return undefined
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (
      (ts.isPropertyAssignment(parent) || ts.isShorthandPropertyAssignment(parent)) &&
      ts.isObjectLiteralExpression(parent.parent) &&
      ts.isVariableDeclaration(parent.parent.parent) &&
      identifierText(parent.parent.parent.name)?.endsWith('Handlers')
    ) {
      const value = ts.isPropertyAssignment(parent) ? parent.initializer : parent.name
      return { route: identifierText(parent.name), whole: node === value }
    }
  }
  return undefined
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
  const coordinated = declaredPolicies(program.getSourceFile(schemaPath))
  const coordinator = program.getSourceFile(join(root, 'backend/api/src/coordinator.ts'))
  const commands = new Set(
    variable(coordinator, 'SHARED_COMMANDS').initializer.elements.map((element) =>
      resolved(checker, checker.getSymbolAtLocation(element))
    )
  )
  const symbolOf = (declaration) => resolved(checker, checker.getSymbolAtLocation(declaration.name))
  const where = (node) => {
    const source = node.getSourceFile()
    return `${normalize(source.fileName)}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`
  }

  // Analyze the program as it is, or with some of its files (a fixture) left
  // out. Both share one compiled program.
  return function check(include = () => true) {
    const sources = allSources.filter((source) => include(normalize(source.fileName)))
    const handlers = registeredHandlers(sources, checker)

    // Identifiers by name, with the local names that imports and re-exports
    // give a function (through any number of renames), so a reference under
    // another name is found too.
    const byName = new Map()
    const aliases = new Map()
    const note = (map, key, value) => map.set(key, [...(map.get(key) ?? []), value])
    for (const source of sources) {
      const visit = (node) => {
        if (ts.isIdentifier(node)) note(byName, node.text, node)
        if ((ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) && node.propertyName)
          note(aliases, node.propertyName.text, node.name.text)
        ts.forEachChild(node, visit)
      }
      visit(source)
    }

    // Where each function is used: the innermost named function around the
    // use, or undefined at a module's top level. Uses in a worker-routes
    // handler map are routes, which `handlers` has.
    const usesOf = (symbol) => {
      const names = new Set([symbol.name])
      for (const name of names) for (const alias of aliases.get(name) ?? []) names.add(alias)
      const uses = []
      for (const node of [...names].flatMap((name) => byName.get(name) ?? [])) {
        if (isDeclarationName(node) || isImportOrExport(node) || inType(node)) continue
        const used = ts.isShorthandPropertyAssignment(node.parent)
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : checker.getSymbolAtLocation(node)
        if (resolved(checker, used) !== symbol) continue
        const entry = handlerEntry(node, normalize(node.getSourceFile().fileName))
        if (entry?.whole) continue
        uses.push({ node, route: entry?.route, owner: owningDeclarations(node)[0] })
      }
      return uses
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
        for (const { node, route, owner } of usesOf(current)) {
          if (route) result.routes.add(route)
          else if (owner) walk(symbolOf(owner))
          else result.unaudited.push(`${where(node)} uses ${current.name} outside a function`)
        }
      }
      walk(symbol)
      return result
    }

    const violations = []
    let found = 0
    for (const source of sources) {
      const file = normalize(source.fileName)
      const visit = (node) => {
        if (ts.isCallExpression(node)) {
          const callee = ts.isPropertyAccessExpression(node.expression)
            ? node.expression.name
            : node.expression
          const symbol = resolved(checker, checker.getSymbolAtLocation(callee))
          if (
            symbol?.declarations?.some((declaration) =>
              sinks[normalize(declaration.getSourceFile().fileName)]?.has(symbol.name)
            )
          ) {
            found++
            const owners = owningDeclarations(node)
            const isSink = owners.some((owner) =>
              sinkImplementations.has(`${file}:${owner.name.text}`)
            )
            const call = `${where(node)} ${symbol.name}`
            const inline = owners.length ? undefined : handlerEntry(node, file)
            if (isSink) {
              // A sink built from other sinks: its own callers are checked.
            } else if (inline) {
              if (!coordinated.has(inline.route))
                violations.push(
                  `${call} is reachable from ${inline.route}, which is not coordinated`
                )
            } else if (!owners.length) {
              violations.push(`${call} is called outside a function`)
            } else {
              const { routes, command, unaudited } = reach(symbolOf(owners[0]))
              for (const route of [...routes].sort())
                if (!coordinated.has(route))
                  violations.push(`${call} is reachable from ${route}, which is not coordinated`)
              for (const use of unaudited) violations.push(`${call}: ${use}`)
              if (!routes.size && !command)
                violations.push(`${call} is outside a coordinated endpoint or command`)
            }
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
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

    return { coordinated, found, violations, helperRoutes }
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
let actual
let withFixture
beforeAll(() => {
  const check = analyzeCoordination({
    [barrelPath]: `export { executeBetResults as placeBets } from './place-bet'`,
    [fixturePath]: `import { runTxn as transferMana } from 'shared/txn/run-txn'
    import { executeBetResults } from 'api/place-bet'
    import { placeBets as placeRenamed } from 'api/coordination-fixture-barrel'
    const approved = () => transferMana()
    const unapproved = () => transferMana()
    const placeThroughComment = () => executeBetResults()
    const placeThroughRenames = () => placeRenamed()
    export const fixtureHandlers = {
      'admin-grant-mana': approved,
      me: unapproved,
      comment: placeThroughComment,
      'fixture-renamed': placeThroughRenames,
      'fixture-inline': () => executeBetResults(),
      'fixture-inline-write': () => transferMana(),
    }`,
  })
  actual = check((file) => !file.includes('coordination-fixture'))
  withFixture = check()
}, 60_000)

it('keeps known balance and ledger writes under declared coordination', () => {
  expect(actual.found).toBeGreaterThan(20)
  expect(actual.violations).toEqual([])
})

it('pins the coordinated endpoints', () => {
  expect([...actual.coordinated].sort()).toEqual(coordinatedEndpoints)
})

it('lists every endpoint that reaches a write helper', () => {
  for (const [key, routes] of Object.entries(endpointOwners)) {
    expect({ [key]: actual.helperRoutes(key) }).toEqual({ [key]: [...routes].sort() })
  }
})

it('reports uncoordinated writes, direct, aliased, inline or through a helper', () => {
  const added = withFixture.violations.filter((entry) => !actual.violations.includes(entry))
  expect(added.filter((entry) => entry.startsWith(fixturePath))).toEqual([
    `${fixturePath}:5 runTxn is reachable from me, which is not coordinated`,
    `${fixturePath}:14 runTxn is reachable from fixture-inline-write, which is not coordinated`,
  ])
  const throughHelper = added.filter((entry) => !entry.startsWith(fixturePath))
  for (const route of ['comment', 'fixture-renamed', 'fixture-inline']) {
    expect(throughHelper.filter((entry) => entry.includes(` from ${route}, `))).not.toEqual([])
  }
  for (const entry of throughHelper)
    expect(entry).toMatch(/is reachable from (comment|fixture-renamed|fixture-inline), which/)
})
