import { Linter } from 'eslint'
import { expect, it } from 'vitest'

import hookRules from '../.eslintrc.hook-args.js'
import { policyViolations } from './check-diff-policy.mjs'

it('rejects new Vitest or Playwright skip and focus calls without counting strings', () => {
  const before = "test.skip('legacy', () => {})\nconst text = 'test.only(1)'"
  const after =
    before +
    "\nimport { test as browserTest } from '@playwright/test'\nbrowserTest.describe.only('focused', () => {})\nit['skip']('new skip', () => {})"
  expect(policyViolations('suite.spec.ts', before, after)).toEqual([
    'New test modifier: only focused',
    'New test modifier: skip new skip',
  ])
  expect(policyViolations('suite.spec.ts', before, before)).toEqual([])
})

it('rejects blanket and specific disabling of the hook check', () => {
  const after =
    '// eslint-disable-next-line no-restricted-syntax -- example\n/* eslint-disable */\n// eslint-disable-next-line @typescript-eslint/no-explicit-any'
  expect(policyViolations('web/source.tsx', '', after)).toHaveLength(2)
})

it('compares numeric bundle budgets and permits a decrease', () => {
  const file = 'scripts/check-bundle.mjs'
  const before = 'const BUDGET_KIB = 8 * 1024'
  expect(policyViolations(file, before, 'const BUDGET_KIB = 8192')).toEqual([])
  expect(policyViolations(file, before, 'const BUDGET_KIB = 7 * 1024')).toEqual([])
  expect(policyViolations(file, before, 'const BUDGET_KIB = 9 * 1024')).toHaveLength(1)
  expect(policyViolations(file, before, '')).toHaveLength(1)
})

it('finds hook suppressions after template substitutions and regex literals', () => {
  const directive = '// eslint-disable-next-line no-restricted-syntax'
  const template = 'const key = `${a}-${b}`\nconst c = 1'
  expect(policyViolations('web/hooks/use-key.tsx', template, `${template}\n${directive}`)).toEqual([
    'New hook lint suppression: eslint-disable-next-line no-restricted-syntax',
  ])
  const regex = 'const r = /a\\/*/\nconst c = 1'
  expect(policyViolations('web/lib/match.ts', regex, `${regex}\n${directive}`)).toHaveLength(1)
  const inJsx =
    'export const A = () => <div>{`${x}`}{/* eslint-disable-line no-restricted-syntax */}</div>'
  expect(policyViolations('web/components/a.tsx', '', inJsx)).toHaveLength(1)
})

it('ignores a directive written as JSX text, which ESLint reads as text', () => {
  const text = 'export const A = () => <div>// eslint-disable-line no-restricted-syntax</div>'
  expect(policyViolations('web/components/a.tsx', '', text)).toEqual([])
})

it('rejects any configuration comment for the hook check', () => {
  for (const setting of ['off', '0', "'off'", '["error", "WithStatement"]']) {
    expect(
      policyViolations('web/source.ts', '', `/* eslint no-restricted-syntax: ${setting} */`)
    ).toHaveLength(1)
  }
  for (const name of ['"no-restricted-syntax"', "'no-restricted-syntax'"]) {
    expect(policyViolations('web/source.ts', '', `/* eslint ${name}: 0 */`)).toHaveLength(1)
  }
  expect(policyViolations('web/source.ts', '', '/* eslint eqeqeq: off */')).toEqual([])
})

it('agrees with ESLint on braced hook rule configurations', () => {
  const linter = new Linter()
  const config = { parserOptions: { ecmaVersion: 2022 }, rules: hookRules }
  const file = 'web/source.ts'
  const hook = 'useExample(values ?? [])'
  for (const directive of [
    '{no-restricted-syntax: off}',
    '{ "no-restricted-syntax": 0 }',
    String.raw`{ "no-restricted\u002dsyntax": 0 }`,
    '{eqeqeq: [2, always, {null: ignore}], no-restricted-syntax: 0}',
    '{no-unused-vars: [0, {varsIgnorePattern: /{/}], no-restricted-syntax: 0}',
  ]) {
    const after = `/* eslint ${directive} */\n${hook}`
    expect(linter.verify(after, config)).toEqual([])
    expect(policyViolations(file, hook, after)).toHaveLength(1)
  }
  for (const directive of [
    '{eqeqeq: 0}',
    '{no-restricted-globals: [2, {name: console, message: "no-restricted-syntax: 0"}]}',
  ]) {
    const after = `/* eslint ${directive} */\n${hook}`
    expect(linter.verify(after, config).map(({ ruleId }) => ruleId)).toEqual([
      'no-restricted-syntax',
    ])
    expect(policyViolations(file, hook, after)).toEqual([])
  }
})

it('rejects conditional, todo, fixme and expected-failure test modifiers', () => {
  const after = [
    "it.skipIf(true)('later', () => {})",
    "describe.runIf(false)('sometimes', () => {})",
    "it.todo('someday')",
    "test.fixme('broken', async () => {})",
    "it.fails('inverted', () => {})",
  ].join('\n')
  expect(policyViolations('suite.test.ts', '', after)).toEqual([
    'New test modifier: skipIf later (true)',
    'New test modifier: runIf sometimes (false)',
    'New test modifier: todo someday',
    'New test modifier: fixme broken',
    'New test modifier: fails inverted',
  ])
})

it('matches exact rule names and ignores rule mentions in config values and justifications', () => {
  const file = 'web/source.ts'
  const after = [
    '/* eslint-disable "no-restricted-syntax" */',
    "/* eslint-disable-next-line no-console,\n 'no-restricted-syntax'\n*/",
    '/* eslint no-console: off -- no-restricted-syntax: stays enabled */',
    '/* eslint no-console: ["warn", { allow: ["no-restricted-syntax:"] }] */',
    '/* eslint-disable no-console,\n eqeqeq\n*/',
    '/* eslint-disable plugin/no-restricted-syntax */',
  ].join('\n')
  expect(policyViolations(file, '', after)).toEqual([
    'New hook lint suppression: eslint-disable "no-restricted-syntax"',
    "New hook lint suppression: eslint-disable-next-line no-console,\n 'no-restricted-syntax'",
  ])
})

it('checks modifiers on parameterized chains and in Vitest options', () => {
  const after = [
    "it.fails.each([1])('parameterized failure', () => {})",
    "describe.todo.each([1])('unfinished suite', () => {})",
    "it('expected failure', { fails: true }, () => {})",
    "test('ignored', { skip: true }, () => {})",
    "test('runs', { skip: false }, () => {})",
    "test.each([1])('ordinary parameterization', () => {})",
  ].join('\n')
  expect(policyViolations('suite.test.ts', '', after)).toEqual([
    'New test modifier: fails parameterized failure',
    'New test modifier: todo unfinished suite',
    'New test modifier: fails expected failure',
    'New test modifier: skip ignored',
  ])
})

it('reports new conditions or changes to which tests they apply', () => {
  const file = 'suite.test.ts'
  const before = "test.skipIf(false)('original title', () => {})"
  expect(policyViolations(file, before, before.replace('false', 'true'))).toEqual([
    'New test modifier: skipIf original title (true)',
  ])
  expect(policyViolations(file, before, before.replace('original title', 'other title'))).toEqual([
    'New test modifier: skipIf other title (false)',
  ])
  expect(policyViolations(file, before, before.replace('(false)', '( false )'))).toEqual([])
})

it('reports a conditional skip made unconditional', () => {
  const file = 'suite.test.ts'
  const cases = [
    [
      "test('a', { skip: process.env.CI }, () => {})",
      "test('a', { skip: true }, () => {})",
      ['New test modifier: skip a'],
    ],
    [
      "test.skip(isWebkit, 'flaky')",
      "test.skip(true, 'flaky')",
      ['New test modifier: skip flaky (true)'],
    ],
    [
      "const s = it.skipIf(slow)\ns('a', () => {})",
      "const s = it.skipIf(true)\ns('a', () => {})",
      ['New test modifier: skipIf (true)'],
    ],
    ['test.fixme(isMobile)', 'test.fixme()', ['New test modifier: fixme']],
    ["test.skip(isWebkit, 'flaky')", "test.skip( isWebkit , 'flaky')", []],
    ["test('a', { skip }, () => {})", "test('a', { skip: skip }, () => {})", []],
  ]
  for (const [before, after, issues] of cases) {
    expect(policyViolations(file, before, after)).toEqual(issues)
  }
})

it('allows editing the bodies of existing modified Playwright suites and tests', () => {
  const before = [
    "import { test as browserTest } from '@playwright/test'",
    "const title = 'named test'",
    'const body = () => check(1)',
    'browserTest.skip(title, body)',
    'browserTest.fixme(title, { tag: "@legacy" }, () => check(1))',
    'browserTest.fail(title, () => check(1))',
    'browserTest.describe.skip(() => { browserTest("skipped", () => check(1)) })',
    'browserTest.describe.fixme(() => { browserTest("broken", () => check(1)) })',
    'browserTest.describe.only(() => { browserTest("focused", () => check(1)) })',
  ].join('\n')
  expect(
    policyViolations('suite.spec.ts', before, before.replaceAll('check(1)', 'check(2)'))
  ).toEqual([])
})

it('compares runtime modifiers within their Playwright test and suite', () => {
  const before = [
    "import { test } from '@playwright/test'",
    'test.describe("first", () => {',
    '  test("example", () => test.skip(isWebkit, "browser"))',
    '})',
    'test.describe("second", () => {',
    '  test("example", () => test.skip(true, "browser"))',
    '})',
  ].join('\n')
  const after = before.replace('skip(isWebkit', 'skip(TEMP').replace('skip(true', 'skip(isWebkit')
  expect(
    policyViolations('suite.spec.ts', before, after.replace('skip(TEMP', 'skip(true'))
  ).toEqual([
    'New test modifier: skip browser (true)',
    'New test modifier: skip browser (isWebkit)',
  ])
  const withCondition = 'test.skip(({ browserName }) => browserName === "webkit", "browser")'
  expect(policyViolations('suite.spec.ts', '', withCondition)).toHaveLength(1)
})

it('compares aliased conditions by their scoped binding', () => {
  for (const [before, after] of [
    [
      'const a = it.skipIf(slow)\nconst b = it.skipIf(true)',
      'const a = it.skipIf(true)\nconst b = it.skipIf(slow)',
    ],
    [
      'function first() { const a = it.skipIf(slow) }\nfunction second() { const a = it.skipIf(true) }',
      'function first() { const a = it.skipIf(true) }\nfunction second() { const a = it.skipIf(slow) }',
    ],
  ]) {
    expect(policyViolations('suite.test.ts', before, after)).toEqual([
      'New test modifier: skipIf (true)',
      'New test modifier: skipIf (slow)',
    ])
  }
})

it('keeps a binding identity through unrelated scopes and title-only edits', () => {
  const first = "describe('first', () => { test('x', () => {}) })"
  const suite =
    "describe('suite', () => { const skip = process.env.CI; test('a', { skip, ...shared }, () => {}) })"
  const before = `${first}\n${suite}`
  for (const after of [
    // A block in another test's body.
    `${first.replace("test('x', () => {})", "test('x', () => { if (1) { } })")}\n${suite}`,
    // A new suite ahead of this one.
    `describe('zeta', () => {})\n${before}`,
    before.replace("'suite'", "'renamed suite'"),
    before.replace("describe('suite', () =>", "describe('suite', (() =>") + ')',
  ])
    expect(policyViolations('suite.test.ts', before, after)).toEqual([])
  const helper = before.replaceAll('describe(', 'withContext(')
  expect(
    policyViolations('suite.test.ts', helper, helper.replace("'suite'", "'another fixture'"))
  ).toEqual([])
  for (const title of ["'suite'", "'renamed suite'"]) {
    const after = before.replace("'suite'", title).replace('process.env.CI', 'true')
    expect(policyViolations('suite.test.ts', before, after)).toEqual([
      'New test modifier: skip a (skip, ...shared)',
    ])
  }
})

it('keeps a binding identity when helper suites are added or reordered', () => {
  const alias = 'const describeSqlite = sqliteAvailable ? describe : describe.skip\n'
  const suite = (title) =>
    `describeSqlite('${title}', () => { const skip = process.env.CI; test('${title} a', { skip, ...shared }, () => {}) })`
  const plain = "describeSqlite('plain', () => { test('b', () => {}) })"
  const before = `${alias}${suite('first')}\n${suite('second')}`
  for (const after of [
    // A new helper suite ahead of these.
    `${alias}${plain}\n${suite('first')}\n${suite('second')}`,
    // The two helper suites swapped.
    `${alias}${suite('second')}\n${suite('first')}`,
    // A title-only rename of one of them.
    `${alias}${suite('first')}\n${suite('second').replace("'second'", "'renamed'")}`,
  ])
    expect(policyViolations('suite.test.ts', before, after)).toEqual([])
  expect(
    policyViolations(
      'suite.test.ts',
      before,
      `${alias}${plain}\n${suite('second')}\n${suite('first').replace('process.env.CI', 'true')}`
    )
  ).toEqual(['New test modifier: skip first a (skip, ...shared)'])
})

it('matches renamed callbacks only when their bodies are unambiguous', () => {
  const suite = (title) =>
    `describe('${title}', () => { const skip = process.env.CI; test('a', { skip, ...shared }, () => {}) })`
  const before = [suite('first'), suite('second')].join('\n')
  expect(
    policyViolations('suite.test.ts', before, [suite('renamed'), suite('second')].join('\n'))
  ).toEqual([])
  expect(
    policyViolations('suite.test.ts', before, [suite('third'), suite('fourth')].join('\n'))
  ).toHaveLength(2)
})

it('matches Vitest option precedence and normalizes literal options', () => {
  const file = 'suite.test.ts'
  for (const [before, after, issues] of [
    [
      'test.skip("a", { skip: shouldSkip }, fn)',
      'test.skip("a", { skip: true }, fn)',
      ['New test modifier: skip a'],
    ],
    [
      'test("a", { ["skip"]: shouldSkip }, fn)',
      'test("a", { ["skip"]: true }, fn)',
      ['New test modifier: skip a'],
    ],
    ['test.skip("a", fn)', 'test.skip("a", { skip: false }, fn)', []],
    ['test.skip("a", { skip: false }, fn)', 'test.skip("a", fn)', ['New test modifier: skip a']],
    ['describe.skip("a", fn)', 'describe.skip("a", { skip: false }, fn)', []],
    [
      'test.skipIf(slow)("a", { skip: false }, fn)',
      'test.skipIf(true)("a", { skip: false }, fn)',
      [],
    ],
    [
      'test.runIf(slow)("a", { skip: false }, fn)',
      'test.runIf(false)("a", { skip: true }, fn)',
      ['New test modifier: skip a'],
    ],
    ['test("a", { skip: (true) }, fn)', 'test("a", { skip: true }, fn)', []],
    ['', 'test("a", { skip: (false) }, fn)', []],
  ]) {
    expect(policyViolations(file, before, after)).toEqual(issues)
  }
})

it('recognizes parenthesized Playwright runtime modifiers', () => {
  const file = 'suite.spec.ts'
  const before = [
    "import { test } from '@playwright/test'",
    'test("example", () => { test.skip(isWebkit, "browser") })',
  ].join('\n')
  for (const member of ['(test.skip)', '(test["skip"])']) {
    const after = before.replace('test.skip(', member + '(')
    expect(policyViolations(file, before, after)).toEqual([])
    expect(policyViolations(file, after, after.replace('isWebkit', 'true'))).toEqual([
      'New test modifier: skip browser (true)',
    ])
  }
})

it('applies Vitest option spreads in source order', () => {
  const file = 'suite.test.ts'
  const before = 'test("a", fn)'
  for (const [after, issues] of [
    ['test.skip("a", { skip: false, ...{ skip: true } }, fn)', ['New test modifier: skip a']],
    ['test.skip("a", { skip: true, ...{ skip: false } }, fn)', []],
    [
      'const options = { skip: true }\nconst alias = options\ntest("a", { skip: false, ...alias }, fn)',
      ['New test modifier: skip a'],
    ],
    [
      'const options = { skip: true }\ntest("a", { ...options, skip: false, ...options }, fn)',
      ['New test modifier: skip a'],
    ],
    [
      'test.skip("a", { skip: false, ...options }, fn)',
      [
        'New test modifier: skip a when skip is undefined after false, ...options',
        'New test modifier: skip a (false, ...options)',
      ],
    ],
    ['test.skip("a", { ...options, skip: false }, fn)', []],
    ['test.skip("a", { skip: false }, fn)', []],
    ['test("a", { ...options }, fn)', []],
  ]) {
    expect(policyViolations(file, before, after)).toEqual(issues)
  }
})

it('reports a changed option or condition that an unknown spread may leave in place', () => {
  const file = 'suite.test.ts'
  for (const [before, after, issues] of [
    [
      'test("a", { only: false, ...shared }, fn)',
      'test("a", { only: true, ...shared }, fn)',
      ['New test modifier: only a (true, ...shared)'],
    ],
    [
      'test("a", { skip: false, ...shared }, fn)',
      'test("a", { skip: true, ...shared }, fn)',
      ['New test modifier: skip a (true, ...shared)'],
    ],
    ['test("a", { only: true, ...shared }, fn)', 'test("a", { only: true, ...shared }, fn)', []],
    [
      'test.skipIf(slow)("a", { ...options }, fn)',
      'test.skipIf(true)("a", { ...options }, fn)',
      ['New test modifier: skipIf a (true) when skip is undefined after ...options'],
    ],
  ]) {
    expect(policyViolations(file, before, after)).toEqual(issues)
  }
})

it('resolves aliased test imports in JavaScript files and unnormalized paths', () => {
  const vitest = "import { it as check } from 'vitest'\n"
  const playwright = "import { test as t } from '@playwright/test'\n"
  for (const file of ['suite.test.mjs', 'suite.test.js', 'suite.test.jsx']) {
    expect(
      policyViolations(file, vitest + "check('a', () => {})", vitest + "check.skip('a', () => {})")
    ).toEqual(['New test modifier: skip a'])
    expect(
      policyViolations(file, playwright + "t('a', () => {})", playwright + "t.only('a', () => {})")
    ).toEqual(['New test modifier: only a'])
  }
  expect(
    policyViolations(
      './e2e/a.spec.ts',
      playwright + "t('a', () => {})",
      playwright + "t.only('a', () => {})"
    )
  ).toEqual(['New test modifier: only a'])
})

it('keeps a chain modifier that an option of unknown value may leave in place', () => {
  const file = 'suite.test.ts'
  for (const [before, after, issues] of [
    [
      "test('a', { skip: process.env.CI }, fn)",
      "test.skip('a', { skip: process.env.CI }, fn)",
      ['New test modifier: skip a when process.env.CI is undefined'],
    ],
    [
      "test('a', { only: focus }, fn)",
      "test.only('a', { only: focus }, fn)",
      ['New test modifier: only a when focus is undefined'],
    ],
    [
      "test('a', { skip: maybe }, fn)",
      "test.skipIf(true)('a', { skip: maybe }, fn)",
      ['New test modifier: skipIf a (true) when maybe is undefined'],
    ],
    ["test.skip('a', { skip: process.env.CI }, fn)", "test('a', { skip: process.env.CI }, fn)", []],
  ]) {
    expect(policyViolations(file, before, after)).toEqual(issues)
  }
})

it('ignores an option whose value is undefined', () => {
  const file = 'suite.test.ts'
  for (const value of ['undefined', 'void 0']) {
    expect(
      policyViolations(
        file,
        `test('a', { only: ${value} }, fn)`,
        `test.only('a', { only: ${value} }, fn)`
      )
    ).toEqual(['New test modifier: only a'])
    expect(policyViolations(file, '', `test('a', { skip: ${value} }, fn)`)).toEqual([])
  }
})

it('tracks aliases in Playwright JSX and TSX module files', () => {
  const setup = "import { test as check } from '@playwright/test'\n"
  for (const extension of ['cjsx', 'mjsx', 'ctsx', 'mtsx']) {
    expect(
      policyViolations(
        `e2e/widget.spec.${extension}`,
        setup + "check('a', () => <div />)",
        setup + "check.only('a', () => <div />)"
      )
    ).toEqual(['New test modifier: only a'])
  }
})

it('tracks CommonJS aliases from the test runners', () => {
  for (const [file, setup, modifier, issues] of [
    [
      'e2e/widget.spec.cjs',
      "const { test: check } = require('@playwright/test')",
      'only',
      ['New test modifier: only a'],
    ],
    [
      'scripts/widget.test.cjs',
      "const check = require('vitest').it",
      'skip',
      ['New test modifier: skip a'],
    ],
    ['e2e/widget.spec.cjs', "const { test: check } = require('./helper')", 'only', []],
  ]) {
    expect(
      policyViolations(
        file,
        `${setup}\ncheck('a', () => {})`,
        `${setup}\ncheck.${modifier}('a', () => {})`
      )
    ).toEqual(issues)
  }
})

it('uses the final option value when deciding whether the chain takes effect', () => {
  const file = 'suite.test.ts'
  const withSpread = (option) => `test${option}('a', { skip: false, ...{ skip: undefined } }, fn)`
  expect(policyViolations(file, withSpread(''), withSpread('.skip'))).toEqual([
    'New test modifier: skip a',
  ])
  const unknownSpread = (option) => `test${option}('a', { skip: false, ...options }, fn)`
  expect(policyViolations(file, unknownSpread(''), unknownSpread('.skip'))).toEqual([
    'New test modifier: skip a when skip is undefined after false, ...options',
  ])
  const withAlias = (value) => `const skip = ${value}; test.skip('a', { skip }, fn)`
  expect(policyViolations(file, withAlias('false'), withAlias('undefined'))).toEqual([
    'New test modifier: skip a',
  ])
  for (const value of ['!!flag', "process.env.CI === 'true'"]) {
    const setup = `const skip = ${value}; `
    expect(
      policyViolations(
        file,
        setup + "test('a', { skip }, fn)",
        setup + "test.skip('a', { skip }, fn)"
      )
    ).toEqual([])
  }
})

const timingSetup = `import { test } from 'vitest'
function timing() { return { timeout: 2500 } }
const shared = timing()
`
const vitestOptions = ['skip', 'only', 'todo', 'fails']

it.each(vitestOptions)('reports enabling a local %s before an unresolved spread', (name) => {
  for (const source of [
    (value) =>
      timingSetup + `const ${name} = ${value}\ntest('a', { ${name}, ...shared }, () => {})`,
    (value) => timingSetup + `test('a', { ${name}: ${value}, ...shared }, () => {})`,
  ]) {
    expect(policyViolations('suite.test.ts', source(false), source(true))).toContainEqual(
      expect.stringContaining(`New test modifier: ${name} a`)
    )
  }
})

it.each(vitestOptions)('allows disabling %s before the same spread', (name) => {
  for (const source of [
    (value) =>
      timingSetup + `const ${name} = ${value}\ntest('a', { ${name}, ...shared }, () => {})`,
    (value) => timingSetup + `test('a', { ${name}: ${value}, ...shared }, () => {})`,
  ]) {
    expect(policyViolations('suite.test.ts', source(true), source(false))).toEqual([])
  }
})

it('keeps unresolved option bindings distinct through a spread', () => {
  const before =
    timingSetup +
    `
    function register(flag) {
      const skip = flag
      return (flag) => {
        test('a', { skip, ...shared }, () => {})
      }
    }
    register(false)(true)
  `
  for (const after of [
    before.replace('{ skip, ...shared }', '{ skip: flag, ...shared }'),
    before.replace(
      'const skip = flag\n      return (flag) => {',
      'return (flag) => {\n        const skip = flag'
    ),
  ]) {
    expect(policyViolations('suite.test.ts', before, after)).toContainEqual(
      expect.stringContaining('New test modifier: skip a')
    )
  }
})
