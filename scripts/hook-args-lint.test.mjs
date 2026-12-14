import { test } from 'vitest'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { ESLint, Linter } from 'eslint'

import rules from '../.eslintrc.hook-args.js'

const linter = new Linter()
const config = { parserOptions: { ecmaVersion: 2022 }, rules }

test('the hook rule permits a fallback for an entire dependency list', () => {
  for (const code of [
    'useMemo(compute, deps ?? [])',
    'React.useEffect(connect, deps || [])',
    'React.useImperativeHandle(ref, makeHandle, deps ?? [])',
    'useState(value ?? [])',
    'React.useRef(value || {})',
  ]) {
    assert.deepEqual(linter.verify(code, config), [], code)
  }
})

test('the hook rule rejects fresh fallbacks compared by identity', () => {
  for (const code of [
    'useListGroupsBySlug(slugs ?? [])',
    'useEffect(connect, [groups ?? []])',
    'React.useMemo(compute, [options || {}])',
    'useImperativeHandle(ref, makeHandle, [options ?? {}])',
  ]) {
    assert.deepEqual(
      linter.verify(code, config).map((message) => message.ruleId),
      ['no-restricted-syntax'],
      code
    )
  }
})

test('the deployed ESLint configurations keep the hook selectors enabled', async () => {
  const cwd = fileURLToPath(new URL('../', import.meta.url))
  const projects = ['web/hooks', 'client-common/src/hooks']
  for (const project of projects) {
    const eslint = new ESLint({ cwd })
    const [result] = await eslint.lintText('useListGroupsBySlug(slugs ?? [])', {
      filePath: project + '/hook-args-fixture.ts',
    })
    assert.ok(
      result.messages.some(
        ({ ruleId, severity }) => ruleId === 'no-restricted-syntax' && severity === 2
      ),
      project
    )
  }
})

test('web ESLint rejects obsolete Tailwind utilities and unknown ARIA variants', async () => {
  const cwd = fileURLToPath(new URL('../', import.meta.url))
  const eslint = new ESLint({ cwd })
  const filePath = 'web/components/tailwind-fixture.tsx'
  for (const classes of [
    'ring-opacity-5!',
    'hover:flex-shrink-0!',
    'bg-opacity-[0.35]',
    'group-aria-visited:underline',
    'peer-aria-visited:underline',
  ]) {
    const [result] = await eslint.lintText(
      `export const Example = () => <div className="${classes}" />`,
      {
        filePath,
      }
    )
    assert.deepEqual(
      result.messages.map(({ ruleId }) => ruleId),
      ['no-restricted-syntax'],
      classes
    )
  }
  const [valid] = await eslint.lintText(
    'export const Example = () => <div className="ring-black/5 hover:shrink-0! aria-invalid:border peer-aria-checked:underline" />',
    { filePath }
  )
  assert.deepEqual(valid.messages, [])
})
