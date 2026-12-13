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

// These helpers prepare writes for their listed endpoints across module or
// function boundaries. Treat a new caller as unaudited until its route or
// command ownership is established.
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

const commandOwners = {
  'backend/shared/src/complete-quest-internal.ts:payQuestReward': 'payQuestReward',
  'backend/shared/src/payout-leagues.ts:payLeaguePrizes': 'payLeaguePrizes',
  'backend/shared/src/txn/run-bounty-txn.ts:runAwardBountyTxn': 'awardBountyCommand',
  'backend/shared/src/txn/transfer.ts:transferCommand': 'transferCommand',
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

function findUncoordinatedWrites(files = {}) {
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
  const getSourceFile = host.getSourceFile.bind(host)
  host.getSourceFile = (fileName, languageVersion, ...args) => {
    const contents = virtualSources.get(fileName)
    return contents === undefined
      ? getSourceFile(fileName, languageVersion, ...args)
      : ts.createSourceFile(fileName, contents, languageVersion, true)
  }
  const program = ts.createProgram([...roots, ...virtualSources.keys()], options, host)
  const sources = [...roots, ...virtualSources.keys()].map((file) => program.getSourceFile(file))
  const checker = program.getTypeChecker()
  const coordinated = declaredPolicies(program.getSourceFile(schemaPath))
  const handlers = registeredHandlers(sources, checker)
  const coordinator = program.getSourceFile(join(root, 'backend/api/src/coordinator.ts'))
  const sharedCommands = new Set(
    variable(coordinator, 'SHARED_COMMANDS').initializer.elements.map(identifierText)
  )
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
          const ownerKey = (owner) => `${file}:${owner.name.text}`
          const canWrite = owners.some((owner) => {
            const key = ownerKey(owner)
            const routes =
              handlers.get(checker.getSymbolAtLocation(owner.name)) ?? endpointOwners[key]
            return (
              (routes?.length && routes.every((route) => coordinated.has(route))) ||
              sharedCommands.has(commandOwners[key]) ||
              sinkImplementations.has(key)
            )
          })
          if (!canWrite) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart())
            violations.push(
              `${file}:${line + 1} calls ${symbol.name} outside a coordinated endpoint or command`
            )
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  return { found, violations }
}

const fixturePath = `${workerRoutes}coordination-fixture.ts`
let result
beforeAll(() => {
  result = findUncoordinatedWrites({
    [fixturePath]: `import { runTxn as transferMana } from 'shared/txn/run-txn'
    const approved = () => transferMana()
    const unapproved = () => transferMana()
    export const fixtureHandlers = { 'admin-grant-mana': approved, me: unapproved }`,
  })
}, 30_000)

it('keeps known balance and ledger writes under declared coordination', () => {
  expect(result.found).toBeGreaterThan(20)
  expect(result.violations.filter((entry) => !entry.startsWith(fixturePath))).toEqual([])
})

it('recognizes coordinated handlers and reports forbidden aliased writes', () => {
  expect(result.violations.filter((entry) => entry.startsWith(fixturePath))).toEqual([
    `${fixturePath}:3 calls runTxn outside a coordinated endpoint or command`,
  ])
})
