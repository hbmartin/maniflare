// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test } from 'vitest'

import { DrawnCheck } from './drawn-check'

async function mount(fresh: boolean) {
  const container = document.createElement('div')
  const root = createRoot(container)
  await act(async () => root.render(<DrawnCheck fresh={fresh} />))
  const check = container.querySelector<HTMLElement>('.motion-check')!
  return {
    root,
    check,
    rerender: (next: boolean) => act(async () => root.render(<DrawnCheck fresh={next} />)),
    drawn: () => check.hasAttribute('data-draw'),
    sparkles: () => check.querySelectorAll('.motion-sparkle i').length,
  }
}

test('a fresh check draws itself and sparkles', async () => {
  const view = await mount(true)
  assert.equal(view.drawn(), true)
  assert.equal(view.sparkles(), 5)
  act(() => view.root.unmount())
})

test('a check already shown is simply there', async () => {
  const view = await mount(false)
  assert.equal(view.drawn(), false)
  assert.equal(view.sparkles(), 0)
  act(() => view.root.unmount())
})

test('found fresh after it showed, it only sparkles: it was drawn already', async () => {
  const view = await mount(false)
  await view.rerender(true)
  assert.equal(view.drawn(), false)
  assert.equal(view.sparkles(), 5)
  act(() => view.root.unmount())
})
