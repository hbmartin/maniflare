// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, test, vi } from 'vitest'

import { PlayMoneyNote, PlayMoneyNoteSeenContext, playMoneyNoteSeen } from './play-money-note'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Root[] = []
afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()))
  document.cookie = 'maniflare-play-money-seen=; Max-Age=0; Path=/'
  vi.restoreAllMocks()
})

// Whether the window is wide enough for the sidebar, where the note sits.
const width = (wide: boolean) =>
  vi
    .spyOn(window, 'matchMedia')
    .mockImplementation((query) => ({ matches: wide, media: query }) as MediaQueryList)

// A page as the server renders it: the note reads who has seen it from the
// request's cookie.
function mount(userId: string) {
  const host = document.createElement('div')
  const root = createRoot(host)
  roots.push(root)
  const seen = playMoneyNoteSeen.ids(document.cookie)
  act(() =>
    root.render(
      <PlayMoneyNoteSeenContext.Provider value={seen}>
        <PlayMoneyNote userId={userId} />
      </PlayMoneyNoteSeenContext.Provider>
    )
  )
  return host
}

const note = (host: HTMLElement) => host.querySelector('[role="note"]')

test('shows once per Member, and Got it hides it', () => {
  width(true)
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

test('a phone, without the sidebar, doesn’t count it as seen', () => {
  width(false)
  mount('ada')
  assert.equal(playMoneyNoteSeen.has(document.cookie, 'ada'), false)
  // The first page with the sidebar shows it.
  width(true)
  assert.ok(note(mount('ada')))
  assert.ok(playMoneyNoteSeen.has(document.cookie, 'ada'))
})
