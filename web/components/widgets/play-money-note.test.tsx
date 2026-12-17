// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, test } from 'vitest'

import { PlayMoneyNote } from './play-money-note'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()))
  localStorage.clear()
})

function mount(userId: string) {
  const host = document.createElement('div')
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(<PlayMoneyNote userId={userId} layout="sidebar" />))
  return host
}

const note = (host: HTMLElement) => host.querySelector('[role="note"]')

test('shows once per Member, and Got it hides it', () => {
  const first = mount('ada')
  assert.match(note(first)?.textContent ?? '', /Ṁ is mana, the club’s play money/)

  // A later page: already seen.
  assert.equal(note(mount('ada')), null)
  // Another Member on this device sees it once too.
  assert.ok(note(mount('grace')))

  const gotIt = [...first.querySelectorAll('button')].find((b) => b.textContent === 'Got it')!
  act(() => gotIt.click())
  assert.equal(note(first), null)
})
