import { createContext, useContext, useEffect, useState } from 'react'

import { Button } from 'web/components/buttons/button'
import { memberListCookie } from 'web/lib/member-list-cookie'

/** The Members who have seen the note in this browser. */
export const playMoneyNoteSeen = memberListCookie('maniflare-play-money-seen')

/** Who has seen the note, as the request's cookie said: see `_app`. */
export const PlayMoneyNoteSeenContext = createContext<string[]>([])

// The sidebar shows from this width up; under it the note isn't seen.
const SIDEBAR_QUERY = '(min-width: 1024px)'

/**
 * A one-time note in the sidebar, above the Balance, that Ṁ is play money.
 * It shows on the first page a Member sees with the sidebar, and never again
 * in this browser: it counts as seen as soon as it shows, and Got it hides
 * it. The server renders it, from a cookie, so the page doesn't move to make
 * room. Phones don't show it: Welcome and How it works explain mana.
 */
export function PlayMoneyNote(props: { userId: string }) {
  const { userId } = props
  const seen = useContext(PlayMoneyNoteSeenContext).includes(userId)
  // Seen on an earlier page: the server's answer, kept for this page's life.
  const [showing] = useState(!seen)
  const [gotIt, setGotIt] = useState(false)

  // Seen once the sidebar shows: now, or when the window widens to it.
  useEffect(() => {
    if (seen) return
    const sidebar = window.matchMedia(SIDEBAR_QUERY)
    const mark = () => {
      if (sidebar.matches) playMoneyNoteSeen.add(userId)
    }
    mark()
    sidebar.addEventListener?.('change', mark)
    return () => sidebar.removeEventListener?.('change', mark)
  }, [seen, userId])

  if (!showing || gotIt) return null
  return (
    <div
      role="note"
      aria-label="About mana"
      className="border-ink-200 bg-canvas-0 text-ink-700 mb-3 flex flex-col gap-1 rounded-lg border p-3 text-sm"
    >
      <p>
        <span className="text-ink-1000 font-semibold">Ṁ is mana</span>, the club’s play money. You
        bet with it, and it can’t be bought or redeemed.
      </p>
      <Button
        size="xs"
        color="gray-white"
        className="-mb-1 -ml-2.5 self-start"
        onClick={() => {
          playMoneyNoteSeen.add(userId)
          setGotIt(true)
        }}
      >
        Got it
      </Button>
    </div>
  )
}
