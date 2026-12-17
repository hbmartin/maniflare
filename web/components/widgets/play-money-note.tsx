import clsx from 'clsx'
import { createContext, useContext, useEffect, useState } from 'react'

import { Button } from 'web/components/buttons/button'
import { createValueStore, useValueStore } from 'web/hooks/use-value-store'
import { memberListCookie } from 'web/lib/member-list-cookie'

/** The Members who have seen the note in this browser. */
export const playMoneyNoteSeen = memberListCookie('maniflare-play-money-seen')

/** Who has seen the note, as the request's cookie said: see `_app`. */
export const PlayMoneyNoteSeenContext = createContext<string[]>([])

// Who chose Got it on this page. The sidebar and the phone header each have a
// copy, one hidden by the breakpoint, so dismissing one hides both: resizing
// across the breakpoint mustn't bring the note back.
const dismissed = createValueStore<readonly string[]>([])

/**
 * A one-time note beside the Balance that Ṁ is play money. It shows on the
 * first page a Member sees with their Balance, and never again in this
 * browser: it counts as seen as soon as it shows, and Got it hides it. The
 * server renders it, from a cookie, so the page doesn't move to make room.
 *
 * `sidebar` sits in the sidebar, above the Balance; `header` sits under the
 * phone header, which shows the Balance.
 */
export function PlayMoneyNote(props: { userId: string; layout: 'sidebar' | 'header' }) {
  const { userId, layout } = props
  const seen = useContext(PlayMoneyNoteSeenContext).includes(userId)
  // Seen on an earlier page: the server's answer, kept for this page's life.
  const [showing] = useState(!seen)
  const gotIt = useValueStore(dismissed).includes(userId)

  useEffect(() => {
    if (!seen) playMoneyNoteSeen.add(userId)
  }, [seen, userId])

  if (!showing || gotIt) return null
  return (
    <div
      role="note"
      aria-label="About mana"
      className={clsx(
        'border-ink-200 bg-canvas-0 text-ink-700 flex flex-col gap-1 rounded-lg border p-3 text-sm',
        layout === 'sidebar' ? 'mb-3' : 'mx-4 mb-3 lg:hidden'
      )}
    >
      <p>
        <span className="text-ink-1000 font-semibold">Ṁ is mana</span>, the club’s play money. You
        bet with it, and it can’t be bought or redeemed.
      </p>
      <Button
        size="xs"
        color="gray-white"
        className="-mb-1 -ml-2.5 self-start"
        onClick={() => dismissed.set([...dismissed.get(), userId])}
      >
        Got it
      </Button>
    </div>
  )
}
