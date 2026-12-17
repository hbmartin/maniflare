import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import parser from '@typescript-eslint/parser'
import { Linter } from 'eslint'

import { isMain } from './is-main.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const sourceFile = /\.(?:[cm]?[jt]s|[jt]sx)$/
const testFile = /\.(?:test|spec)\.[^.]+$/
const stateHooks = /^(useState|usePersistent(?:InMemory|Local)?State)$/

const memberName = (node) =>
  node?.type !== 'MemberExpression'
    ? undefined
    : node.computed
      ? node.property.value
      : node.property.name

const objectName = (node) => (node?.type === 'Identifier' ? node.name : memberName(node))

const functionNode = (node) =>
  /^(ArrowFunctionExpression|FunctionExpression|FunctionDeclaration)$/.test(node.type)

const rule = (create) => ({ meta: { schema: [] }, create })

export const mechanicalRules = {
  'cached-intl': rule((context) => ({
    CallExpression(node) {
      if (
        node.arguments.length >= 2 &&
        /^(toLocaleString|toLocaleDateString)$/.test(memberName(node.callee))
      ) {
        context.report({
          node,
          message: 'Use numberFormat or dateTimeFormat from common/util/intl.',
        })
      }
    },
  })),

  // Mana is written by formatMoney and its kin (common/util/format), which
  // round, sign and group it the one way the style guide sets. Building
  // "Ṁ" + a number by hand skips that.
  'mana-format': rule((context) => {
    const file = path.relative(root, context.getFilename())
    // Files that use the glyph itself, not an amount.
    const glyphOnly = {
      'web/public/custom-components/manaCoin.tsx': 'the mana sign on its own',
      'web/components/editor/emoji/emoji-suggestion.ts': 'the :mana: emoji’s character',
      'web/components/widgets/amount-input.tsx': 'the input’s prefix, beside the number typed',
      'web/components/charts/helpers.tsx': 'the axis kind the chart compares against',
      'web/components/charts/generic-charts.tsx': 'the axis kind the chart compares against',
      'web/components/portfolio/portfolio-graph.tsx': 'the axis kind the chart compares against',
    }
    if (file in glyphOnly) return {}
    const message = 'Write mana with formatMoney or formatMoneyChange from common/util/format.'
    const endsWithGlyph = (text) => /(Ṁ|M\$)\s*$/.test(text)
    return {
      MemberExpression(node) {
        if (memberName(node) === 'moneyMoniker') context.report({ node, message })
      },
      TemplateLiteral(node) {
        if (node.quasis.slice(0, -1).some((quasi) => endsWithGlyph(quasi.value.cooked ?? '')))
          context.report({ node, message })
      },
      Literal(node) {
        if (typeof node.value === 'string' && /M\$\d/.test(node.value))
          context.report({ node, message })
      },
      // The glyph, then anything but text: an amount in braces, or in an
      // element of its own (an animated number, say).
      JSXText(node) {
        const next = node.parent?.children?.[node.parent.children.indexOf(node) + 1]
        if (endsWithGlyph(node.value) && next && next.type !== 'JSXText')
          context.report({ node, message })
      },
      BinaryExpression(node) {
        if (
          node.operator === '+' &&
          node.left.type === 'Literal' &&
          typeof node.left.value === 'string' &&
          endsWithGlyph(node.left.value)
        )
          context.report({ node, message })
      },
    }
  }),

  'persistent-local-storage': rule((context) => ({
    CallExpression(node) {
      const method = memberName(node.callee)
      if (!/^(removeItem|clear)$/.test(method)) return
      const rawLocalStorage = (value) =>
        value?.type === 'Identifier'
          ? value.name === 'localStorage'
          : memberName(value) === 'localStorage' &&
            /^(window|globalThis|self)$/.test(objectName(value.object))
      const receiver = node.callee.object
      const storageAlias = () => {
        if (receiver?.type !== 'Identifier') return false
        let scope = context.getScope()
        while (scope && !scope.set.has(receiver.name)) scope = scope.upper
        const binding = scope?.set.get(receiver.name)?.defs[0]
        return rawLocalStorage(binding?.node.init)
      }
      if (!rawLocalStorage(receiver) && !storageAlias()) return

      const file = path.relative(root, context.getFilename())
      const key = node.arguments[0] && context.getSourceCode().getText(node.arguments[0])
      const independentKeys = {
        'web/lib/auth/client.ts': ['CACHED_USER_KEY'],
        'web/lib/auth/sign-in-request.ts': ['PREFIX + requestId', 'key'],
        'web/hooks/use-next-market-prompt.ts': ['OVERRIDE_STORAGE_KEY'],
      }
      if (file === 'web/lib/util/persistent-local.ts') return
      if (method === 'removeItem' && key && independentKeys[file]?.includes(key)) return

      context.report({
        node,
        message:
          'Use removePersistentLocalState or clearPersistentLocalState so pending writes are cleared.',
      })
    },
  })),

  'sqlite-syntax': rule((context) => {
    const databaseMethod =
      /^(prepare|exec|query|one|oneOrNone|many|manyOrNone|none|map|multi|assert)$/
    const sqlStart = /^\s*(?:select|insert|update|delete|with|create|drop|alter|pragma|replace)\b/i
    const sqlLiterals = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\[[^\]]*\]/g
    const postgres = /=\s*any\s*\(|\bunnest\s*\(|\bfor\s+update\b|\bnow\s*\(/gi
    const check = (node, text) => {
      const { parent } = node
      const explicitSql =
        (parent.type === 'TaggedTemplateExpression' && objectName(parent.tag) === 'sql') ||
        (parent.type === 'CallExpression' &&
          parent.arguments[0] === node &&
          databaseMethod.test(memberName(parent.callee)))
      const bareSql = text.replace(sqlLiterals, (value) => ' '.repeat(value.length))
      if (!explicitSql && !sqlStart.test(bareSql)) return

      for (const [syntax] of bareSql.matchAll(postgres)) {
        context.report({
          node,
          message:
            'SQLite does not support ' + syntax + ' here. See the D1 SQL guidance in AGENTS.md.',
        })
      }
    }
    return {
      TemplateLiteral(node) {
        check(node, node.quasis.map(({ value }) => value.cooked ?? value.raw).join('?'))
      },
      Literal(node) {
        if (typeof node.value === 'string') check(node, node.value)
      },
    }
  }),

  'state-updater-setter': rule((context) => {
    const candidates = []
    const calls = []
    const aliases = new Set()
    return {
      ImportSpecifier(node) {
        if (stateHooks.test(node.imported.name)) aliases.add(node.local.name)
      },
      VariableDeclarator(node) {
        if (node.id.type === 'ArrayPattern' && node.init?.type === 'CallExpression') {
          candidates.push(node)
        }
      },
      CallExpression(node) {
        if (node.callee.type === 'Identifier') calls.push(node)
      },
      'Program:exit'() {
        const scopes = context.getSourceCode().scopeManager.scopes
        const references = new Map()
        const bindings = new Map()
        for (const scope of scopes) {
          for (const ref of scope.references) {
            if (ref.resolved) references.set(ref.identifier, ref.resolved)
          }
          for (const variable of scope.variables) {
            for (const id of variable.identifiers) bindings.set(id, variable)
          }
        }
        const setters = new Set()
        for (const { id, init } of candidates) {
          const setter = id.elements[1]
          const hook = objectName(init.callee)
          if (setter?.type === 'Identifier' && (stateHooks.test(hook) || aliases.has(hook))) {
            setters.add(bindings.get(setter))
          }
        }
        const isSetter = (call) =>
          references.has(call.callee) && setters.has(references.get(call.callee))
        for (const node of calls.filter(isSetter)) {
          let scope = node.parent
          while (scope && !functionNode(scope)) scope = scope.parent
          const outer = scope?.parent
          if (outer?.type === 'CallExpression' && outer.arguments[0] === scope && isSetter(outer)) {
            context.report({
              node,
              message:
                'Call the state setters separately. A functional updater only computes its next state.',
            })
          }
        }
      },
    }
  }),
}

const linter = new Linter()
linter.defineParser('typescript', parser)
for (const [name, rule] of Object.entries(mechanicalRules)) {
  linter.defineRule(name, rule)
}

function applicableRules(file) {
  if (testFile.test(file) || file.endsWith('.d.ts')) return []
  const rules = []
  if (/^(backend\/|worker\/|common\/src\/db\/)/.test(file)) {
    rules.push('sqlite-syntax')
  }
  if (/^(backend\/|worker\/|common\/|client-common\/|web\/)/.test(file)) {
    rules.push('cached-intl')
  }
  if (/^(client-common\/|web\/)/.test(file)) {
    rules.push('mana-format', 'persistent-local-storage', 'state-updater-setter')
  }
  return rules
}

export function lintMechanical(source, file, rules = applicableRules(file)) {
  if (!rules.length) return []
  return linter.verify(
    source,
    {
      parser: 'typescript',
      parserOptions: { ecmaVersion: 2022, sourceType: 'module', ecmaFeatures: { jsx: true } },
      rules: Object.fromEntries(rules.map((name) => [name, 'error'])),
    },
    { filename: path.join(root, file), allowInlineConfig: false }
  )
}

function main() {
  const given = process.argv.slice(2)
  const files = given.length
    ? given.map((file) => path.relative(root, path.resolve(file)))
    : execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
        cwd: root,
        encoding: 'utf8',
      }).split('\0')
  for (const file of new Set(files)) {
    if (!sourceFile.test(file) || !applicableRules(file).length) continue
    const absolute = path.join(root, file)
    if (!existsSync(absolute)) continue
    for (const result of lintMechanical(readFileSync(absolute, 'utf8'), file)) {
      console.error(
        file +
          ':' +
          result.line +
          ':' +
          result.column +
          ' ' +
          result.message +
          ' (' +
          (result.ruleId ?? 'parser') +
          ')'
      )
      process.exitCode = 1
    }
  }
}

if (isMain(import.meta.url)) {
  main()
}
