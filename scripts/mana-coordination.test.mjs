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

function referenceSymbol(checker, node) {
  const target = ts.isPropertyAccessExpression(node)
    ? node.name
    : ts.isElementAccessExpression(node)
      ? ts.skipOuterExpressions(node.argumentExpression)
      : node
  return resolved(
    checker,
    ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
      ? checker.getShorthandAssignmentValueSymbol(node.parent)
      : checker.getSymbolAtLocation(target)
  )
}

function valueSymbol(checker, expression) {
  const seen = new Set()
  while (expression) {
    const symbol = referenceSymbol(checker, ts.skipOuterExpressions(expression))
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
const continuationAssignments = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
  ts.SyntaxKind.AmpersandAmpersandEqualsToken,
])
// Operators whose value can be either operand.
const eitherOperand = new Set([
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
])

const isContinuationMember = (node) =>
  (ts.isPropertyAssignment(node) ||
    ts.isShorthandPropertyAssignment(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node)) &&
  ts.isObjectLiteralExpression(node.parent) &&
  continuationNames.has(memberName(node.name))

function memberName(name) {
  if (name && ts.isComputedPropertyName(name)) {
    const key = ts.skipOuterExpressions(name.expression)
    return ts.isStringLiteralLike(key) ? key.text : undefined
  }
  return identifierText(name)
}

function memberAccess(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text
  if (ts.isElementAccessExpression(node)) {
    const key = ts.skipOuterExpressions(node.argumentExpression)
    if (ts.isStringLiteralLike(key)) return key.text
  }
}

const promiseMethods = new Set(['then', 'catch', 'finally'])

function promiseReceiver(call, checker) {
  const callee = ts.skipOuterExpressions(call.expression)
  if (!promiseMethods.has(memberAccess(callee))) return
  const declaration = checker.getResolvedSignature(call)?.declaration
  if (declaration?.getSourceFile().hasNoDefaultLib) return callee.expression
}

function waitsForCall(reference, checker) {
  const callee = outerExpression(reference)
  const call = callee.parent
  if (!ts.isCallExpression(call) || call.expression !== callee) return false
  let value = outerExpression(call)
  for (;;) {
    const { parent } = value
    if (
      ts.isAwaitExpression(parent) ||
      ts.isReturnStatement(parent) ||
      (ts.isArrowFunction(parent) && parent.body === value)
    )
      return true
    if (!ts.isPropertyAccessExpression(parent) && !ts.isElementAccessExpression(parent))
      return false
    const method = outerExpression(parent)
    const chain = method.parent
    if (
      !ts.isCallExpression(chain) ||
      chain.expression !== method ||
      promiseReceiver(chain, checker) !== value
    )
      return false
    value = outerExpression(chain)
  }
}

function forEachReturn(fn, onValue) {
  if (!fn?.body) return
  if (ts.isArrowFunction(fn) && !ts.isBlock(fn.body)) return onValue(fn.body)
  const visit = (node) => {
    if (ts.isFunctionLike(node)) return
    if (ts.isReturnStatement(node) && node.expression) onValue(node.expression)
    else ts.forEachChild(node, visit)
  }
  visit(fn.body)
}

function valuesBefore(read, initializer, writes) {
  const owner = ts.findAncestor(read, ts.isFunctionLike) ?? read.getSourceFile()
  const values = initializer ? [initializer] : []
  const readStart = read.getStart()
  for (const write of writes) {
    const writeOwner = ts.findAncestor(write, ts.isFunctionLike) ?? write.getSourceFile()
    if (write.end > readStart || writeOwner !== owner) continue
    const statement = outerExpression(write).parent
    if (
      ts.isExpressionStatement(statement) &&
      ts.isBlock(statement.parent) &&
      contains(statement.parent, read)
    ) {
      // A direct assignment in a containing block supersedes earlier possible values.
      values.length = 0
    }
    values.push(write.right)
  }
  return values
}

function continuationParts(sources, maps, checker, wrapsCallback, afterCommandCall) {
  const parts = new Map()
  const tracedFunctions = new Set()
  const traceReturns = (fn, onValue) => {
    if (fn) tracedFunctions.add(fn)
    forEachReturn(fn, onValue)
  }
  const assignments = new Map()
  const variableWrites = new Map()
  const afterCommandArguments = []
  // Every `continue` or `postCommit` member, and every value assigned to one.
  const members = []

  const visit = (node) => {
    if (ts.isCallExpression(node) && node.arguments[0] && afterCommandCall(node.expression)) {
      afterCommandArguments.push(node.arguments[0])
    } else if (isContinuationMember(node)) {
      members.push(node)
    } else if (
      ts.isBinaryExpression(node) &&
      continuationAssignments.has(node.operatorToken.kind)
    ) {
      const left = ts.skipOuterExpressions(node.left)
      if (ts.isIdentifier(left) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        const symbol = referenceSymbol(checker, left)
        if (symbol) {
          const writes = variableWrites.get(symbol) ?? []
          writes.push(node)
          variableWrites.set(symbol, writes)
        }
      } else {
        const name = memberAccess(left)
        if (continuationNames.has(name)) members.push(node.right)
        if (continuationNames.has(name) || name === 'result') {
          const symbol = valueSymbol(checker, left.expression)
          if (symbol) {
            const writes = assignments.get(symbol) ?? []
            writes.push({ name, value: node.right })
            assignments.set(symbol, writes)
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  for (const source of sources) visit(source)

  function callable(expression, seen = new Set()) {
    const node = ts.skipOuterExpressions(expression)
    if (seen.has(node)) return undefined
    seen.add(node)
    if (isInlineCallback(node) || ts.isMethodDeclaration(node)) return node
    if (ts.isCallExpression(node) && wrapsCallback(node.expression) && node.arguments[1])
      return callable(node.arguments[1], seen)
    if (!isValueReference(node)) return undefined
    const declaration = valueSymbol(checker, node)?.valueDeclaration
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
      return callable(declaration.initializer, seen)
    if (
      declaration &&
      (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration))
    )
      return declaration
  }

  function traceCall(call, onValue) {
    const callee = ts.skipOuterExpressions(call.expression)
    const name = memberAccess(callee)
    if (name === 'tx' || name === 'txIf') {
      const declaration = checker.getResolvedSignature(call)?.declaration
      if (
        declaration &&
        normalize(declaration.getSourceFile().fileName) === 'backend/shared/src/db/client.ts'
      ) {
        const argument = call.arguments.at(-1)
        if (argument) traceReturns(callable(argument), onValue)
        return
      }
    }
    const fn = callable(call.expression)
    if (fn) return traceReturns(fn, onValue)
    const receiver = promiseReceiver(call, checker)
    if (!receiver) return
    const handlers = call.arguments.map((handler) => callable(handler))
    // An absent or unrecognized fulfillment handler may pass the value through.
    if (name !== 'then' || !handlers[0]) onValue(receiver)
    if (name !== 'finally') for (const handler of handlers) traceReturns(handler, onValue)
  }

  const callbacks = new Set()
  function traceCallback(expression) {
    const node = ts.skipOuterExpressions(expression)
    if (callbacks.has(node)) return
    callbacks.add(node)
    if (ts.isConditionalExpression(node)) {
      parts.set(node.condition, 'eager')
      traceCallback(node.whenTrue)
      traceCallback(node.whenFalse)
    } else if (ts.isCallExpression(node)) {
      parts.set(node, 'eager')
      traceCall(node, traceCallback)
    } else {
      parts.set(node, 'deferred')
      // Whoever receives this callback calls it, whether or not the object it
      // came from has a `result`.
      const name = memberAccess(node)
      if (continuationNames.has(name)) traceResult(node.expression, name, false)
    }
  }

  function variableValues(read) {
    const binding = referenceSymbol(checker, read)
    const declaration = binding?.valueDeclaration
    if (declaration && ts.isVariableDeclaration(declaration))
      return valuesBefore(read, declaration.initializer, variableWrites.get(binding) ?? [])
  }

  function propertyDeclarations(access, key) {
    const receiver = ts.skipOuterExpressions(access.expression)
    const symbol =
      referenceSymbol(checker, access) ?? checker.getTypeAtLocation(receiver).getProperty(key)
    const declarations = symbol?.declarations?.filter(
      (node) =>
        ts.isPropertyAssignment(node) ||
        ts.isShorthandPropertyAssignment(node) ||
        ts.isGetAccessorDeclaration(node)
    )
    if (declarations?.length) return declarations

    // An annotated object can resolve to a type signature with no value.
    const values = ts.isIdentifier(receiver) ? (variableValues(receiver) ?? []) : [receiver]
    return values.flatMap((value) => {
      const object = ts.skipOuterExpressions(value)
      if (!ts.isObjectLiteralExpression(object)) return []
      const property = object.properties.findLast((property) => memberName(property.name) === key)
      return property ? [property] : []
    })
  }

  // A local container used only by static property returns cannot expose its
  // other properties. A final assignment with no later read cannot escape.
  const localReferences = new Map()
  function referencesTo(declaration) {
    const name = declaration.name
    const owner = ts.findAncestor(declaration, ts.isFunctionLike)
    if (!owner?.body || !ts.isIdentifier(name)) return
    if (!localReferences.has(declaration)) {
      const symbol = checker.getSymbolAtLocation(name)
      const references = []
      const visit = (node) => {
        if (
          ts.isIdentifier(node) &&
          node.text === name.text &&
          !isDeclarationName(node) &&
          !inType(node) &&
          referenceSymbol(checker, node) === symbol
        ) {
          references.push(node)
        }
        ts.forEachChild(node, visit)
      }
      visit(owner.body)
      localReferences.set(declaration, { owner, references })
    }
    return localReferences.get(declaration)
  }

  function returnedProperties(object) {
    const declaration = outerExpression(object).parent
    if (
      !ts.isVariableDeclaration(declaration) ||
      !(declaration.parent.flags & ts.NodeFlags.Const) ||
      !object.properties.every(
        (property) =>
          (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) &&
          memberName(property.name) !== undefined &&
          memberName(property.name) !== '__proto__'
      )
    )
      return

    const uses = referencesTo(declaration)
    if (!uses) return
    const keys = new Set()
    for (const reference of uses.references) {
      const receiver = outerExpression(reference)
      const access = receiver.parent
      const key = memberAccess(access)
      if (
        key === undefined ||
        access.expression !== receiver ||
        !ts.isReturnStatement(outerExpression(access).parent) ||
        ts.findAncestor(reference, ts.isFunctionLike) !== uses.owner
      )
        return

      keys.add(key)
    }
    return keys
  }

  function enclosingProperty(object) {
    const property = outerExpression(object).parent
    if (ts.isPropertyAssignment(property) && ts.isObjectLiteralExpression(property.parent))
      return property
  }

  function isUnreadObject(object) {
    const property = enclosingProperty(object)
    if (property) {
      const keys = returnedProperties(property.parent)
      return keys !== undefined && !keys.has(memberName(property.name))
    }

    const value = outerExpression(object)
    const assignment = value.parent
    if (ts.isVariableDeclaration(assignment) && assignment.initializer === value) {
      const uses = referencesTo(assignment)
      if (!uses) return false
      const binding = checker.getSymbolAtLocation(assignment.name)
      const writes = variableWrites.get(binding) ?? []
      return (
        writes.length > 0 &&
        uses.references.every(
          (read) =>
            writes.some((write) => ts.skipOuterExpressions(write.left) === read) ||
            (ts.findAncestor(read, ts.isFunctionLike) === uses.owner &&
              !valuesBefore(read, value, writes).includes(value))
        )
      )
    }
    if (!ts.isBinaryExpression(assignment) || assignment.right !== value) return false
    const left = ts.skipOuterExpressions(assignment.left)
    if (!ts.isIdentifier(left) || assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken)
      return false
    const declaration = referenceSymbol(checker, left)?.valueDeclaration
    if (!declaration || !ts.isVariableDeclaration(declaration)) return false
    const uses = referencesTo(declaration)
    const statement = outerExpression(assignment).parent
    return (
      uses &&
      ts.isExpressionStatement(statement) &&
      statement.parent === uses.owner.body &&
      uses.references.every(
        (read) =>
          read === left ||
          (read.end <= assignment.pos && ts.findAncestor(read, ts.isFunctionLike) === uses.owner)
      )
    )
  }

  // Objects only an endpoint receives, returned without a `result`: the
  // endpoint never calls their `continue`.
  const bare = new Set()
  // Whether only an endpoint can call `fn`: an inline handler in a handler map,
  // one of its methods, or an inline callback a wrapper there takes. Other code
  // can call any other function and read its `continue`, so a named handler
  // gets no exemption, even when nothing else uses it.
  function endpointOnly(fn) {
    if (!fn) return false
    if (ts.isMethodDeclaration(fn)) return maps.has(fn.parent)
    if (!isInlineCallback(fn)) return false
    let value = outerExpression(fn)
    const call = value.parent
    if (ts.isCallExpression(call) && wrapsCallback(call.expression) && call.arguments[1] === value)
      value = outerExpression(call)
    const entry = value.parent
    return ts.isPropertyAssignment(entry) && entry.initializer === value && maps.has(entry.parent)
  }
  const results = new Map()
  // The members and assigned values the trace classified.
  const reached = new Set()
  const mayHaveResult = (object) =>
    object.properties.some((property) => {
      if (ts.isSpreadAssignment(property)) return true
      const name = memberName(property.name)
      return (
        name === 'result' ||
        (name === '__proto__' && ts.isPropertyAssignment(property)) ||
        (name === undefined && ts.isComputedPropertyName(property.name))
      )
    })

  // `requireResult`: the value reaches an endpoint, which calls `continue` only
  // when the object it returns has a `result`.
  function traceResult(expression, name, requireResult) {
    const node = ts.skipOuterExpressions(expression)
    const keys = results.get(node) ?? new Set()
    const key = requireResult ? 'endpoint result' : name
    if (keys.has(key)) return
    keys.add(key)
    results.set(node, keys)
    const trace = (value) => traceResult(value, name, requireResult)

    if (ts.isAwaitExpression(node)) {
      trace(node.expression)
    } else if (ts.isConditionalExpression(node)) {
      trace(node.whenTrue)
      trace(node.whenFalse)
    } else if (ts.isBinaryExpression(node) && eitherOperand.has(node.operatorToken.kind)) {
      trace(node.left)
      trace(node.right)
    } else if (ts.isCallExpression(node)) {
      traceCall(node, trace)
    } else if (ts.isObjectLiteralExpression(node)) {
      if (requireResult && !mayHaveResult(node)) {
        const property = enclosingProperty(node)
        const container = property?.parent
        if (
          container &&
          endpointOnly(ts.findAncestor(container, ts.isFunctionLike)) &&
          returnedProperties(container)?.has(memberName(property.name))
        )
          bare.add(node)
        return
      }
      for (const property of [...node.properties].reverse()) {
        if (ts.isSpreadAssignment(property)) {
          traceResult(property.expression, name, false)
          continue
        }
        if (memberName(property.name) !== name) continue
        reached.add(property)
        if (ts.isPropertyAssignment(property)) traceCallback(property.initializer)
        else if (ts.isShorthandPropertyAssignment(property)) traceCallback(property.name)
        else if (ts.isMethodDeclaration(property)) parts.set(property, 'deferred')
        else if (ts.isGetAccessorDeclaration(property)) traceReturns(property, traceCallback)
        break
      }
    } else if (ts.isIdentifier(node)) {
      // Resolve the binding at this read. A const alias reads a mutable variable
      // at its initializer, before any later reassignment to that variable.
      const values = variableValues(node)
      if (!values) return
      const writes = assignments.get(valueSymbol(checker, node)) ?? []
      const needsResult = requireResult && !writes.some((write) => write.name === 'result')
      for (const value of values) traceResult(value, name, needsResult)
      if (
        needsResult &&
        values.length &&
        values.every((value) => {
          const object = ts.skipOuterExpressions(value)
          return ts.isObjectLiteralExpression(object) && !mayHaveResult(object)
        })
      )
        return
      for (const write of writes) {
        if (write.name !== name) continue
        reached.add(write.value)
        traceCallback(write.value)
      }
    } else {
      const key = memberAccess(node)
      if (key === undefined) return
      for (const property of propertyDeclarations(node, key)) {
        if (ts.isPropertyAssignment(property)) trace(property.initializer)
        else if (ts.isShorthandPropertyAssignment(property)) trace(property.name)
        else if (ts.isGetAccessorDeclaration(property)) traceReturns(property, trace)
      }
    }
  }

  for (const map of maps) {
    for (const property of map.properties) {
      const handler = ts.isMethodDeclaration(property)
        ? property
        : ts.isShorthandPropertyAssignment(property)
          ? property.name
          : property.initializer
      if (!handler) continue
      const fn = callable(handler)
      const onlyEndpoint = endpointOnly(fn)
      traceReturns(fn, (value) => {
        const object = ts.skipOuterExpressions(value)
        if (onlyEndpoint && ts.isObjectLiteralExpression(object) && !mayHaveResult(object))
          bare.add(object)
        traceResult(value, 'continue', true)
      })
    }
  }
  for (const argument of afterCommandArguments) traceCallback(argument)

  // The trace follows the usual ways a callback reaches an endpoint's result.
  // A `continue` or `postCommit` it didn't reach still counts as running after
  // commit, so a shape it can't follow (destructuring, a reassigned `let`, a
  // helper's parameter, Object.assign) is reported, not let through.
  for (const member of members) {
    if (reached.has(member)) continue
    const object = member.parent
    if (ts.isObjectLiteralExpression(object) && (bare.has(object) || isUnreadObject(object)))
      continue
    parts.set(member, 'deferred')
  }
  return { parts, tracedFunctions }
}

function continuationUse(node, parts) {
  let crossedFunction = false
  let preparation
  for (let child = node; child; child = child.parent) {
    const part = parts.get(child)
    if (part === 'deferred') return part
    if (part === 'eager' && preparation === undefined)
      preparation = crossedFunction ? 'unknown' : 'eager'
    if (ts.isFunctionLike(child)) crossedFunction = true
  }
  return preparation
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
    const { parts, tracedFunctions } = continuationParts(
      sources,
      maps,
      checker,
      wrapsCallback,
      afterCommandCall
    )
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

    // Whether the function that `node` runs in passes its result on to a
    // traced result: it's the owner the walk follows, or a traced function
    // that only its one consumer can call. Tracing a method shows that one
    // caller waits for it, not that every caller does (a timer, say).
    function hasTracedFunction(node, owner) {
      const frame = ts.findAncestor(node, ts.isFunctionLike)
      if (!frame || frame === owner) return true
      const anonymous =
        isInlineCallback(frame) || (ts.isMethodDeclaration(frame) && maps.has(frame.parent))
      if (anonymous && tracedFunctions.has(frame)) return true
      if (!owner?.initializer) return false
      const initializer = ts.skipOuterExpressions(owner.initializer)
      if (initializer === frame) return true
      return (
        ts.isCallExpression(initializer) &&
        wrapsCallback(initializer.expression) &&
        initializer.arguments[1] &&
        ts.skipOuterExpressions(initializer.arguments[1]) === frame
      )
    }

    const contextOf = (node) => {
      const entry = handlerEntry(node, maps)
      if (entry?.whole || entry?.registration) return entry
      const continuation = continuationUse(node, parts)
      if (continuation === 'deferred' || continuation === 'unknown') return { continuation }
      const owner = owningDeclaration(node, wrapsCallback)
      if (continuation === 'eager' && !hasTracedFunction(node, owner))
        return { continuation: 'unknown' }
      return owner ? { owner, continuation } : { route: entry?.route, continuation }
    }

    const routeProblem = (route, eager) => {
      if (!coordinated.has(route)) return `is reachable from ${route}, which is not coordinated`
      if (eager && policies.get(route) !== 'always')
        return `prepares a continuation from ${route}, which is only conditionally coordinated`
    }

    // The routes and shared commands from which a function can run, and the
    // uses the walk couldn't follow.
    const reach = (symbol, eager = false) => {
      const result = { routes: new Set(), eagerRoutes: new Set(), command: false, unaudited: [] }
      const seen = new Set()
      const seenEager = new Set()
      const addRoute = (route, preparesContinuation) => {
        result.routes.add(route)
        if (preparesContinuation) result.eagerRoutes.add(route)
      }
      const walk = (current, preparesContinuation) => {
        const visited = preparesContinuation ? seenEager : seen
        if (visited.has(current)) return
        visited.add(current)
        if (commands.has(current)) {
          result.command = true
          return
        }
        for (const route of handlers.get(current) ?? []) addRoute(route, preparesContinuation)
        for (const node of references.get(current) ?? []) {
          const { whole, registration, continuation, route, owner } = contextOf(node)
          if (whole) continue
          if (continuation === 'deferred')
            result.unaudited.push(`${where(node)} uses ${current.name} after commit`)
          else if (continuation === 'unknown')
            result.unaudited.push(`${where(node)} uses ${current.name} in an untraced callback`)
          else if (registration)
            result.unaudited.push(`${where(node)} uses ${current.name} while registering a handler`)
          else {
            const needsLock = preparesContinuation || continuation === 'eager'
            // A call returned from a callback is waited for only if the
            // callback's own caller waits for it: `setTimeout(() => prepare())`.
            if (needsLock && !hasTracedFunction(node, owner))
              result.unaudited.push(`${where(node)} uses ${current.name} in an untraced callback`)
            else if (needsLock && !waitsForCall(node, checker))
              result.unaudited.push(`${where(node)} does not wait for ${current.name}`)
            else if (route) addRoute(route, needsLock)
            else if (owner) walk(symbolOf(owner), needsLock)
            else result.unaudited.push(`${where(node)} uses ${current.name} outside a function`)
          }
        }
      }
      walk(symbol, eager)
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
        const { registration, continuation, route, owner } = contextOf(node)
        const outer = outerExpression(node)
        if (!ts.isCallExpression(outer.parent) || outer.parent.expression !== outer) {
          violations.push(`${call} is referenced without a traceable call`)
          continue
        }
        found++
        const file = normalize(node.getSourceFile().fileName)
        const eager = continuation === 'eager'
        if (continuation === 'deferred') {
          violations.push(`${call} runs after commit`)
        } else if (continuation === 'unknown') {
          violations.push(`${call} is called in an untraced callback`)
        } else if (registration) {
          violations.push(`${call} is evaluated while registering a handler`)
        } else if (eager && !waitsForCall(node, checker)) {
          violations.push(`${call} is not awaited while preparing a continuation`)
        } else if (!eager && owner && sinkImplementations.has(`${file}:${owner.name.text}`)) {
          // A sink built from other sinks: its own callers are checked.
        } else if (route) {
          const problem = routeProblem(route, eager)
          if (problem) violations.push(`${call} ${problem}`)
        } else if (!owner) {
          violations.push(`${call} is called outside a function`)
        } else {
          const { routes, eagerRoutes, command, unaudited } = reach(symbolOf(owner), eager)
          for (const route of [...routes].sort()) {
            const problem = routeProblem(route, eagerRoutes.has(route))
            if (problem) violations.push(`${call} ${problem}`)
          }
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
const continuationFixturePath = `${workerRoutes}coordination-fixture-continuations.ts`
const continuationFixture = `import { runTxn } from 'shared/txn/run-txn'
import { afterCommand } from 'shared/coordinator/commands'
import type { Db, Tx } from 'shared/db/client'
declare const db: Db
declare const tx: Tx
declare const data: Parameters<typeof runTxn>[1]
declare const cached: { result: {} } | undefined
const notification = (_: unknown) => async () => {}
const finish = <T,>(out: T) => out
const resultKey = 'result'
const replyPrototype = { result: {} }
const createWithdrawal = (inner: Tx) => ({
  postCommit: async () => runTxn(inner, data), // forwarded postCommit
})
async function removeLiquidity() {
  const written = await db.tx(async (inner) => createWithdrawal(inner))
  return { result: {}, continue: written.postCommit }
}
const createRefund = (inner: Tx) => ({
  postCommit: async () => runTxn(inner, data), // destructured postCommit
})
async function refund() {
  const { postCommit } = await db.tx(async (inner) => createRefund(inner))
  return { result: {}, continue: postCommit }
}
async function voteMain() {
  return { result: {}, continue: notification(await runTxn(tx, data)) } // caught chain
}
async function prepareForThen() {
  return { result: {}, continue: notification(await runTxn(tx, data)) } // then pass-through
}
async function prepareForFinally() {
  return { result: {}, continue: notification(await runTxn(tx, data)) } // finally pass-through
}
async function prepareForConditionalBet() {
  return { result: {}, continue: notification(await runTxn(tx, data)) } // eager in conditional route
}
export const fixtureHandlers = {
  'delete-market': () => ({ result: {}, ['continue']: async () => runTxn(tx, data) }), // computed key
  unresolve: () => ({
    result: {},
    get continue() { return async () => runTxn(tx, data) }, // getter
  }),
  'repay-loan': () => {
    const out: { result: {}; continue?: () => Promise<unknown> } = { result: {} }
    const alias = out
    alias['continue'] ??= async () => runTxn(tx, data) // nullish assignment
    return out
  },
  'claim-free-loan': () => {
    const out: { result: {}; continue?: () => Promise<unknown> } = { result: {} }
    out.continue ||= async () => runTxn(tx, data) // OR assignment
    return out
  },
  claimmanalink: () => {
    const out = { result: {}, continue: async (): Promise<unknown> => {} }
    out.continue &&= async () => runTxn(tx, data) // AND assignment
    return out
  },
  'market/:contractId/remove-liquidity': removeLiquidity,
  'admin-grant-mana': () => {
    const callback = { continue: async () => runTxn(tx, data) } // spread callback
    return { result: {}, ...callback }
  },
  'cast-poll-vote': () => {
    const out: { result?: {}; continue?: () => Promise<unknown> } = {}
    out.continue = async () => runTxn(tx, data) // assigned envelope
    out.result = {}
    return out
  },
  'super-ban-user': () => ({
    continue: async () => runTxn(tx, data), // result has no envelope
  }),
  managram: async () => {
    const steps = { async continue() { await runTxn(tx, data) } } // local method
    await steps.continue()
    return { result: {} }
  },
  'cancel-bounty': async () => {
    afterCommand(notification(await runTxn(tx, data))) // eager argument
    afterCommand(notification(runTxn(tx, data))) // unawaited preparation
    setTimeout(async () => {
      afterCommand(notification(await runTxn(tx, data))) // scheduled preparation
    }, 0)
    afterCommand(async () => {
      afterCommand(notification(await runTxn(tx, data))) // inside deferred callback
    })
    return { result: {} }
  },
  'market/:contractId/add-liquidity': refund,
  bet: () => {
    let out: { result: {}; continue?: () => Promise<unknown> } = { result: {} }
    out = { result: {}, continue: async () => runTxn(tx, data) } // reassigned let
    return out
  },
  'multi-bet': () => {
    const helpers = {
      build: () => ({ result: {}, continue: async () => runTxn(tx, data) }), // helper method
    }
    return helpers.build()
  },
  'multi-sell': () => finish({ result: {}, continue: async () => runTxn(tx, data) }), // parameter
  'market/:contractId/sell': () =>
    db.tx(async () => 1).then(() => ({ result: {}, continue: async () => runTxn(tx, data) })), // then
  'market/:contractId/rebalance': () => {
    const out: { result: {}; continue?: () => Promise<unknown> } = { result: {} }
    Object.assign(out, { continue: async () => runTxn(tx, data) }) // Object.assign
    return out
  },
  'market/:contractId/answer': async () =>
    cached ?? { result: {}, continue: notification(await runTxn(tx, data)) }, // nullish fallback
  'market/:contractId/resolve': async () =>
    await voteMain().catch((error: unknown) => {
      throw error
    }),
}
export const tracedResultHandlers = {
  'market/:contractId/sell': () => prepareForThen().then(undefined, () => ({ result: {} })),
  'market/:contractId/resolve': () => prepareForFinally().finally(() => {}),
  'market/:contractId/rebalance': () => db.tx(async () => 1).then(async () => ({
    result: {},
    continue: notification(await runTxn(tx, data)), // then fulfillment
  })),
  'delete-market': () => ({
    [resultKey]: {}, continue: async () => runTxn(tx, data), // computed result
  }),
  unresolve: () => ({
    __proto__: replyPrototype, continue: async () => runTxn(tx, data), // inherited result
  }),
  me: async () => ({
    result: {}, continue: notification(await runTxn(tx, data)), // eager in uncoordinated route
  }),
  bet: () => prepareForConditionalBet(),
}
type Reply = { result: {}; continue?: () => Promise<unknown> }
export const resultFlowHandlers = {
  'delete-market': () => {
    const replies = {
      ok: { result: {}, continue: async () => runTxn(tx, data) }, // returned property
      unused: { result: {}, continue: async () => runTxn(tx, data) },
    }
    return replies.ok
  },
  'claim-free-loan': () => {
    const ok = { result: {}, continue: async () => runTxn(tx, data) } // returned bracket property
    const replies = { ok }
    return replies['ok']
  },
  'admin-grant-mana': () => {
    const replies: { ok: Reply } = {
      ok: { result: {}, continue: async () => runTxn(tx, data) }, // returned typed property
    }
    return replies.ok
  },
  'repay-loan': (p: { alternate: boolean }) => {
    let out: Reply = { result: {}, continue: async () => runTxn(tx, data) }
    out = { result: {}, continue: async () => runTxn(tx, data) } // reassigned envelope
    if (p.alternate) {
      out = { result: {}, continue: async () => runTxn(tx, data) } // conditionally assigned envelope
    }
    return out
  },
  'cancel-bounty': () => {
    let out: Reply
    out = { result: {}, continue: async () => runTxn(tx, data) } // assigned without initializer
    return out
  },
  managram: () => {
    let out: Reply = { result: {} }
    const captured = out
    out = { result: {}, continue: async () => runTxn(tx, data) }
    return captured
  },
  'super-ban-user': () => {
    const replies = { ok: { continue: async () => runTxn(tx, data) } }
    return replies.ok
  },
}
async function prepareForTimer() {
  return { result: {}, continue: notification(await runTxn(tx, data)) } // prepared for a timer
}
const bareReplies = () => {
  const replies = { ok: { continue: async () => runTxn(tx, data) } } // bare container callback
  return replies.ok
}
const reusedBare = async () => ({
  continue: async () => runTxn(tx, data), // forwarded from a reused bare handler
})
const destructuredBare = async () => ({
  continue: async () => runTxn(tx, data), // destructured from a reused bare handler
})
const namedBare = async () => ({
  continue: async () => runTxn(tx, data), // named bare handler
})
export const callbackFlowHandlers = {
  'market/:contractId/resolve': () => prepareForTimer(),
  'cancel-bounty': async () => {
    setTimeout(() => prepareForTimer(), 0) // timer
    const reply = bareReplies()
    afterCommand(reply.continue)
    return { result: {} }
  },
  'multi-bet': () => {
    const helpers = {
      async build() {
        return { result: {}, continue: notification(await runTxn(tx, data)) } // traced method
      },
    }
    setTimeout(() => helpers.build(), 0)
    return helpers.build()
  },
  'super-ban-user': reusedBare,
  managram: async () => {
    const reply = await reusedBare()
    return { result: {}, continue: reply.continue }
  },
  'admin-grant-mana': destructuredBare,
  'repay-loan': async () => {
    const { continue: later } = await destructuredBare()
    afterCommand(later)
    return { result: {} }
  },
  unresolve: namedBare,
  'delete-market': async () => {
    let out: Reply = { result: {} }
    await db.tx(async () => {
      out = { result: {}, continue: async () => runTxn(tx, data) } // assigned in a callback
    })
    return out
  },
  'claim-free-loan': () => {
    let box = { ok: { result: {}, continue: async (): Promise<unknown> => {} } }
    box = { ok: { result: {}, continue: async () => runTxn(tx, data) } } // reassigned container
    return box.ok
  },
  claimmanalink: () => {
    let out: Reply | undefined
    out ??= { result: {}, continue: async () => runTxn(tx, data) } // logical assignment
    return out
  },
  'cast-poll-vote': (p: { steps: { done: boolean }[] }) => {
    let out: Reply = { result: {} }
    for (const step of p.steps) {
      if (step.done) return out
      out = { result: {}, continue: async () => runTxn(tx, data) } // assigned later in a loop
    }
    return { result: {} }
  },
}
`

let actual
let withFixture
beforeAll(() => {
  const check = analyzeCoordination({
    [barrelPath]: `export { executeBetResults as placeBets } from './place-bet'`,
    [fixturePath]: routeFixture,
    [continuationFixturePath]: continuationFixture,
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
  const throughHelper = added.filter(
    (entry) => !entry.startsWith(fixturePath) && !entry.startsWith(continuationFixturePath)
  )
  for (const route of ['comment', 'fixture-renamed', 'fixture-brackets', 'fixture-inline']) {
    expect(throughHelper.some((entry) => entry.includes(` from ${route}, `))).toBe(true)
  }
  for (const entry of throughHelper)
    expect(entry).toMatch(
      /is reachable from (comment|fixture-renamed|fixture-brackets|fixture-inline), which/
    )
})

it('checks returned callbacks and distinguishes eager work from deferred work', () => {
  const where = (label) => {
    const line =
      continuationFixture.split('\n').findIndex((line) => line.endsWith('// ' + label)) + 1
    expect(line).toBeGreaterThan(0)
    return `${continuationFixturePath}:${line}`
  }
  const diagnostic = (label, message) => `${where(label)} runTxn ${message}`
  const expected = [
    ...[
      'computed key',
      'getter',
      'nullish assignment',
      'OR assignment',
      'AND assignment',
      'forwarded postCommit',
      'spread callback',
      'assigned envelope',
      'returned property',
      'returned bracket property',
      'returned typed property',
      'reassigned envelope',
      'conditionally assigned envelope',
      'assigned without initializer',
      // Shapes the trace can't follow: each counts as running after commit.
      // That includes a local object's `continue` method called in place.
      'local method',
      'destructured postCommit',
      'reassigned let',
      'helper method',
      'parameter',
      'then',
      'Object.assign',
      'computed result',
      'inherited result',
      'inside deferred callback',
      'assigned in a callback',
      'reassigned container',
      'logical assignment',
      'assigned later in a loop',
      // An object without a `result` is exempt only when nothing but an
      // endpoint receives it. Anything else may call its `continue`.
      'bare container callback',
      'forwarded from a reused bare handler',
      'destructured from a reused bare handler',
      // A named handler could be called elsewhere, so it gets no exemption.
      'named bare handler',
    ].map((label) => diagnostic(label, 'runs after commit')),
    diagnostic('unawaited preparation', 'is not awaited while preparing a continuation'),
    diagnostic('scheduled preparation', 'is called in an untraced callback'),
    // A traced method may have callers that don't wait for it.
    diagnostic('traced method', 'is called in an untraced callback'),
    // A caller of a function that prepares a continuation, in a callback its
    // own caller doesn't wait for.
    `${where('prepared for a timer')} runTxn: ${where('timer')} uses prepareForTimer in an untraced callback`,
    diagnostic('eager in uncoordinated route', 'is reachable from me, which is not coordinated'),
    diagnostic(
      'eager in conditional route',
      'prepares a continuation from bet, which is only conditionally coordinated'
    ),
  ]
  expect(
    withFixture.violations.filter((entry) => entry.startsWith(continuationFixturePath))
  ).toEqual(expected.sort())
})
