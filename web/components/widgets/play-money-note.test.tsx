// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, test } from 'vitest'

import { PlayMoneyNote, PlayMoneyNoteSeenContext, playMoneyNoteSeen } from './play-money-note'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()))
  document.cookie = 'maniflare-play-money-seen=; Max-Age=0; Path=/'
})

// A page as the server renders it: the note reads who has seen it from the
// request's cookie.
function mount(userId: string, layout: 'sidebar' | 'header' = 'sidebar') {
  const host = document.createElement('div')
  const root = createRoot(host)
  roots.push(root)
  const seen = playMoneyNoteSeen.ids(document.cookie)
  act(() =>
    root.render(
      <PlayMoneyNoteSeenContext.Provider value={seen}>
        <PlayMoneyNote userId={userId} layout={layout} />
      </PlayMoneyNoteSeenContext.Provider>
    )
  )
  return host
}

const note = (host: HTMLElement) => host.querySelector('[role="note"]')

test('shows once per Member, and Got it hides it', () => {
  const first = mount('ada')
  assert.match(note(first)?.textContent ?? '', /Ṁ is mana, the club’s play money/)
  // Seen as soon as it shows, in a cookie the next request carries.
  assert.ok(playMoneyNoteSeen.has(document.cookie, 'ada'))

  // A later page: already seen.
  assert.equal(note(mount('ada')), null)
  // Another Member in this browser sees it once too.
  assert.ok(note(mount('grace')))
  assert.deepEqual(playMoneyNoteSeen.ids(document.cookie), ['ada', 'grace'])

  const gotIt = [...first.querySelectorAll('button')].find((b) => b.textContent === 'Got it')!
  act(() => gotIt.click())
  assert.equal(note(first), null)
})

test('Got it in the sidebar also hides the phone header’s copy', () => {
  // Both copies render on a first page; the breakpoint shows one of them.
  const seen = playMoneyNoteSeen.ids(document.cookie)
  const host = document.createElement('div')
  const root = createRoot(host)
  roots.push(root)
  act(() =>
    root.render(
      <PlayMoneyNoteSeenContext.Provider value={seen}>
        <PlayMoneyNote userId="linus" layout="sidebar" />
        <PlayMoneyNote userId="linus" layout="header" />
      </PlayMoneyNoteSeenContext.Provider>
    )
  )
  assert.equal(host.querySelectorAll('[role="note"]').length, 2)
  const gotIt = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Got it')!
  act(() => gotIt.click())
  assert.equal(host.querySelectorAll('[role="note"]').length, 0)
})
