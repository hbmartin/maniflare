// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, test, vi } from 'vitest'

import { clearPersistentLocalState } from 'web/lib/util/persistent-local'
import { CollapsibleContent } from './collapsible-content'

vi.mock('./read-content', () => ({ Content: () => <p>A long description</p> }))

let height = 0
let width = 300
const observers: (() => void)[] = []
const disconnected: (() => void)[] = []
beforeEach(() => {
  height = 0
  width = 300
  observers.length = 0
  disconnected.length = 0
  clearPersistentLocalState()
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => height)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => width)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: () => void) {}
      observe() {
        observers.push(this.callback)
      }
      disconnect() {
        disconnected.push(this.callback)
      }
    }
  )
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test('collapses content that grows past the threshold after it mounts, and only while it is', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <CollapsibleContent content="text" stateKey="grows" mediaSize="md" defaultCollapse />
      )
    )
    assert.equal(container.textContent?.includes('Show more'), false)
    assert.equal(observers.length, 1)

    // The lazily loaded renderer lays out the full description.
    height = 400
    act(() => observers.at(-1)?.())
    assert.equal(container.textContent?.includes('Show more'), true)
    // The collapsed box observes the content it holds.
    assert.equal(disconnected.length, 1)
    assert.equal(observers.length, 2)

    // A description that was only tall while it loaded opens again.
    height = 100
    act(() => observers.at(-1)?.())
    assert.equal(container.textContent?.includes('Show more'), false)

    // Laid out at no width, text is tall for no reason.
    width = 0
    height = 2860
    act(() => observers.at(-1)?.())
    assert.equal(container.textContent?.includes('Show more'), false)
  } finally {
    act(() => root.unmount())
  }
})

test('collapses content that is already tall on its first layout', async () => {
  height = 400
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <CollapsibleContent content="text" stateKey="tall" mediaSize="md" defaultCollapse />
      )
    )
    assert.equal(container.textContent?.includes('Show more'), true)
  } finally {
    act(() => root.unmount())
  }
})
