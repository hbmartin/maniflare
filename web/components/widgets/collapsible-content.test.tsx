// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, test, vi } from 'vitest'

import { CollapsibleContent } from './collapsible-content'

vi.mock('./read-content', () => ({ Content: () => <a href="#details">Description link</a> }))

let height = 0
let width = 300
const observers: (() => void)[] = []
const disconnected: (() => void)[] = []
beforeEach(() => {
  height = 0
  width = 300
  observers.length = 0
  disconnected.length = 0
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

test('clips only tall content as its natural height changes', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(<CollapsibleContent content="text" mediaSize="md" defaultCollapse />)
    )
    assert.equal(observers.length, 1)
    const resize = observers[0]
    assert.equal(container.textContent?.includes('Show more'), false)

    // The lazily loaded renderer lays out the full description.
    height = 400
    act(resize)
    assert.equal(container.textContent?.includes('Show more'), true)

    // A hidden description can report zero height. Keep the last visible layout.
    width = 0
    height = 0
    act(resize)
    assert.equal(container.textContent?.includes('Show more'), true)

    width = 300
    height = 100
    act(resize)
    assert.equal(container.textContent?.includes('Show more'), false)

    // Laid out at no width, text is tall for no reason.
    width = 0
    height = 2860
    act(resize)
    assert.equal(container.textContent?.includes('Show more'), false)
    assert.equal(observers.length, 1)
    assert.equal(disconnected.length, 0)
  } finally {
    act(() => root.unmount())
  }
  assert.deepEqual(disconnected, observers)
})

test('collapses content that is already tall on its first layout', async () => {
  height = 400
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(<CollapsibleContent content="text" mediaSize="md" defaultCollapse />)
    )
    assert.equal(container.textContent?.includes('Show more'), true)
  } finally {
    act(() => root.unmount())
  }
})

test('an expanded description keeps the same focused link when it shrinks and grows', async () => {
  height = 400
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () =>
      root.render(
        <CollapsibleContent
          content="text"
          mediaSize="md"
          defaultCollapse
          showMorePlacement="bottom"
        />
      )
    )
    const button = container.querySelector('button')
    const link = container.querySelector('a')
    assert.ok(button)
    assert.ok(link)
    assert.equal(button.textContent, 'Show more')
    act(() => button.click())
    assert.equal(container.querySelector('button'), null)
    link.focus()
    assert.equal(document.activeElement, link)

    height = 100
    act(observers[0])
    assert.equal(container.querySelector('a'), link)
    assert.equal(document.activeElement, link)

    height = 400
    act(observers[0])
    assert.equal(container.querySelector('a'), link)
    assert.equal(document.activeElement, link)
    assert.equal(container.querySelector('button'), null)
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})
