// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, vi } from 'vitest'

import { GetStarted } from './get-started'
import type { Step } from './get-started-steps'

vi.mock('web/hooks/use-user', () => ({ useUser: () => ({ id: 'u' }) }))

const steps = (...done: Step['key'][]): Step[] =>
  (['bet', 'comment', 'create', 'photo'] as const).map((key) => ({
    key,
    done: done.includes(key),
  }))

async function show(list: Step[]) {
  const container = document.createElement('div')
  const root = createRoot(container)
  await act(async () => root.render(<GetStarted steps={list} onDismiss={() => {}} />))
  const drawn = () =>
    [...container.querySelectorAll('li')]
      .filter((li) => li.querySelector('[data-draw]'))
      .map((li) => li.textContent?.replace(/, (done|to do)$/, ''))
  const checks = () => container.querySelectorAll('.motion-check').length
  return { root, drawn, checks }
}

test('a step done since the list last showed draws its check, once', async () => {
  const first = await show(steps('bet'))
  assert.deepEqual(first.drawn(), ['Place a bet'])
  act(() => first.root.unmount())

  // Shown before: the check is simply there.
  const again = await show(steps('bet'))
  assert.equal(again.checks(), 1)
  assert.deepEqual(again.drawn(), [])
  act(() => again.root.unmount())

  // Only the newly done step draws.
  const later = await show(steps('bet', 'comment'))
  assert.equal(later.checks(), 2)
  assert.deepEqual(later.drawn(), ['Comment on a market'])
  act(() => later.root.unmount())
})
