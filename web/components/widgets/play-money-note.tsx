import clsx from 'clsx'
import { useEffect, useState } from 'react'

import { Button } from 'web/components/buttons/button'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'

/**
 * A one-time note beside the Balance that Ṁ is play money. It shows on the
 * first page a Member sees with their Balance, and never again on this
 * device: it counts as seen as soon as it shows, and Got it hides it.
 *
 * `sidebar` sits in the sidebar, above the Balance; `header` sits under the
 * phone header, which shows the Balance.
 */
export function PlayMoneyNote(props: { userId: string; layout: 'sidebar' | 'header' }) {
  const { userId, layout } = props
  const [seen, setSeen, ready] = usePersistentLocalState(false, `play-money-note-seen-${userId}`, {
    immediate: true,
  })
  const [showing, setShowing] = useState(false)

  useEffect(() => {
    if (ready && !seen) {
      setShowing(true)
      setSeen(true)
    }
  }, [ready, seen, setSeen])

  if (!showing) return null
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
        onClick={() => setShowing(false)}
      >
        Got it
      </Button>
    </div>
  )
}
