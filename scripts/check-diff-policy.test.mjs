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
