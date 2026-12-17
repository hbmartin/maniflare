// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { StickyBetBar } from './sticky-bet-bar'

// The last observer made, so a test can say where the inline buttons are.
let observed: ((entry: Partial<IntersectionObserverEntry>) => void) | undefined
class FakeObserver {
  constructor(callback: IntersectionObserverCallback) {
    observed = (entry) => callback([entry as IntersectionObserverEntry], this as never)
  }
  observe() {}
  disconnect() {}
}

let root: Root
let container: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', FakeObserver)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  observed = undefined
  vi.unstubAllGlobals()
})

const onYes = vi.fn()
function render(enabled = true) {
  const watched = document.createElement('div')
  act(() =>
    root.render(
      <StickyBetBar
        watched={watched}
        enabled={enabled}
        chance="9% chance"
        options={[{ name: 'Bet YES', label: 'Bet YES', onClick: onYes }]}
      />
    )
  )
}
const above = { isIntersecting: false, boundingClientRect: { bottom: 40 } as DOMRect }
const below = { isIntersecting: false, boundingClientRect: { bottom: 2000 } as DOMRect }
const inView = { isIntersecting: true, boundingClientRect: { bottom: 400 } as DOMRect }
const scroll = (entry: Partial<IntersectionObserverEntry>) =>
  act(() => observed!({ rootBounds: { top: 112 } as DOMRect, ...entry }))
const bar = () => container.querySelector('section[aria-label="Bet on this market"]')
const room = () => document.documentElement.style.getPropertyValue('--bet-bar-height')

test('shows once the inline buttons scroll up past the headers, and makes room', () => {
  render()
  expect(bar()).toBeNull()
  scroll(below)
  expect(bar()).toBeNull()
  scroll(inView)
  expect(bar()).toBeNull()
  scroll(above)
  expect(bar()).not.toBeNull()
  expect(room()).toBe('3.75rem')
  act(() => bar()!.querySelector('button')!.click())
  expect(onYes).toHaveBeenCalledOnce()
  // Back up to the buttons: it goes, and so does its room.
  scroll(inView)
  expect(bar()).toBeNull()
  expect(room()).toBe('')
})

test('stays away when betting is off, or a dialog or the resolve panel is open', () => {
  render(false)
  scroll(above)
  expect(bar()).toBeNull()
})

test('gives way while a Member types, and comes back after', async () => {
  render()
  scroll(above)
  const comment = document.createElement('textarea')
  document.body.append(comment)
  act(() => comment.focus())
  expect(bar()).toBeNull()
  const check = document.createElement('input')
  check.type = 'checkbox'
  document.body.append(check)
  await act(async () => {
    check.focus()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(bar()).not.toBeNull()
  comment.remove()
  check.remove()
})
