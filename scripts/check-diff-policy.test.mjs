import { expect, it } from 'vitest'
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

it('rejects conditional, todo, fixme and expected-failure test modifiers', () => {
  const after = [
    "it.skipIf(true)('later', () => {})",
    "describe.runIf(false)('sometimes', () => {})",
    "it.todo('someday')",
    "test.fixme('broken', async () => {})",
    "it.fails('inverted', () => {})",
  ].join('\n')
  expect(policyViolations('suite.test.ts', '', after)).toEqual([
    'New test modifier: skipIf',
    'New test modifier: runIf',
    'New test modifier: todo someday',
    'New test modifier: fixme broken',
    'New test modifier: fails inverted',
  ])
})
