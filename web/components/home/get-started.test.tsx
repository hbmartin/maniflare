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
  await act(async () =>
    root.render(<GetStarted steps={list} folded={false} onFold={() => {}} onDismiss={() => {}} />)
  )
  const drawn = () =>
    [...container.querySelectorAll('li')]
      .filter((li) => li.querySelector('[data-draw]'))
      // The step's title: its punch's stamp beside it is decoration.
      .map((li) => li.querySelector('p')?.textContent?.replace(/, (done|to do)$/, ''))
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

test('folded, the checklist is one row naming the next step, and opens again', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  const fold = vi.fn()
  const render = (folded: boolean) =>
    act(async () =>
      root.render(
        <GetStarted steps={steps('bet')} folded={folded} onFold={fold} onDismiss={() => {}} />
      )
    )
  await render(true)
  const toggle = container.querySelector('h2 button') as HTMLButtonElement
  assert.equal(toggle.getAttribute('aria-expanded'), 'false')
  assert.match(toggle.textContent ?? '', /Club initiation1 of 4 done· Next: comment on a market/)
  assert.equal((container.querySelector('ol') as HTMLOListElement).hidden, true)
  // Dismiss is in the open checklist only.
  assert.equal(container.querySelector('[aria-label="Dismiss club initiation"]'), null)
  await act(async () => toggle.click())
  assert.deepEqual(fold.mock.calls, [[false]])

  await render(false)
  assert.equal(toggle.getAttribute('aria-expanded'), 'true')
  assert.doesNotMatch(toggle.textContent ?? '', /Next/)
  assert.equal((container.querySelector('ol') as HTMLOListElement).hidden, false)
  assert.ok(container.querySelector('[aria-label="Dismiss club initiation"]'))
  await act(async () => toggle.click())
  assert.deepEqual(fold.mock.calls, [[false], [true]])
  act(() => root.unmount())
})

test('unchosen, it folds on a phone and opens on wider screens, by CSS until hydrated', async () => {
  for (const wide of [false, true]) {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) => ({ matches: wide, media: query }) as MediaQueryList
    )
    const container = document.createElement('div')
    const root = createRoot(container)
    const fold = vi.fn()
    await act(async () =>
      root.render(
        <GetStarted steps={steps('bet')} folded={undefined} onFold={fold} onDismiss={() => {}} />
      )
    )
    const list = container.querySelector('ol') as HTMLOListElement
    // The server can't know the width: the list is there, folded by CSS below sm.
    assert.equal(list.hidden, false)
    assert.match(list.className, /max-sm:hidden/)
    const toggle = container.querySelector('h2 button') as HTMLButtonElement
    assert.equal(toggle.getAttribute('aria-expanded'), String(wide))
    // Pressing it chooses the other way, for every screen.
    await act(async () => toggle.click())
    assert.deepEqual(fold.mock.calls, [[wide]])
    act(() => root.unmount())
    vi.restoreAllMocks()
  }
})
