// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { StickyBetBar } from './sticky-bet-bar'

// The last observer made, so a test can say where the inline buttons are.
let observed: ((entry: Partial<IntersectionObserverEntry>) => void) | undefined
let rootMargin: string | undefined
class FakeObserver {
  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    observed = (entry) => callback([entry as IntersectionObserverEntry], this as never)
    rootMargin = options?.rootMargin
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
const watched = document.createElement('div')
function render(enabled = true, chance = '9%') {
  act(() =>
    root.render(
      <StickyBetBar
        watched={watched}
        enabled={enabled}
        chance={`${chance} chance`}
        options={[{ id: 'YES', name: `Bet YES at ${chance}`, label: 'Bet YES', onClick: onYes }]}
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
const shown = () => !!bar() && !bar()!.classList.contains('hidden')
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
  // Hidden, not removed: its button is still there to take focus back.
  expect(bar()).not.toBeNull()
  expect(shown()).toBe(false)
  expect(room()).toBe('')
  const check = document.createElement('input')
  check.type = 'checkbox'
  document.body.append(check)
  await act(async () => {
    check.focus()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(shown()).toBe(true)
  comment.remove()
  check.remove()
})

test('switches where the stuck headers end, safe area included, as measured', () => {
  // The market's toolbar sticks under a phone header grown by a 47px inset.
  const toolbar = document.createElement('div')
  toolbar.dataset.marketToolbar = ''
  toolbar.style.top = '103px'
  Object.defineProperty(toolbar, 'offsetHeight', { value: 56 })
  document.body.append(toolbar)
  render()
  expect(rootMargin).toBe('-159px 0px 0px 0px')
  toolbar.remove()
})

test('a live chance keeps the same button, so focus on it stays', () => {
  render()
  scroll(above)
  const button = bar()!.querySelector('button')!
  render(true, '12%')
  expect(bar()!.querySelector('button')).toBe(button)
  expect(button.getAttribute('aria-label')).toBe('Bet YES at 12%')
})

test('a field in a dialog isn’t typing: the bar is back, focusable, as the dialog goes', () => {
  render()
  scroll(above)
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  const amount = document.createElement('input')
  dialog.append(amount)
  document.body.append(dialog)
  act(() => amount.focus())
  // Hidden under the dialog by CSS, not as typing.
  expect(shown()).toBe(true)
  act(() => dialog.remove())
  expect(shown()).toBe(true)
})
