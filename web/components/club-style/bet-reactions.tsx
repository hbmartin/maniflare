import clsx from 'clsx'
import { useContext, useEffect, useSyncExternalStore } from 'react'

import type { Bet } from 'common/bet'
import type { MarketContract } from 'common/contract'
import { tradingAllowed } from 'common/contract'
import { BET_REACTIONS, BET_REACTION_TYPES, type BetReactionType } from 'common/reaction'
import { TakeOtherSideContext } from 'web/components/club-style/take-other-side'
import { usePageShownCount } from 'web/hooks/use-page-visible'
import { useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { createBetReactionStore } from './bet-reaction-store'

// The page's reactions on bets (bet-reaction-store): read together for the
// bets shown, written one at a time per bet.
const store = createBetReactionStore({
  read: (contentIds) => api('comment-reactions', { contentIds, contentType: 'bet' }),
  write: (contentId, reactionType, remove) =>
    api('react', { contentId, contentType: 'bet', reactionType, remove }),
})

function useTally(betId: string) {
  useSyncExternalStore(store.subscribe, store.version, () => 0)
  return store.tally(betId)
}

const LABELS: Record<BetReactionType, string> = {
  fire: 'Fire',
  clown: 'Clown',
  brain: 'Big brain',
  salute: 'Salute',
}

/**
 * Under a bet in the trades list: the club's reactions to it, and Take the
 * other side, which opens a bet the opposite way on a yes/no market.
 */
export function BetReactions(props: {
  bet: Bet
  contract: MarketContract
  /** Lines the row up with the trade's text, past its avatar. */
  className?: string
}) {
  const { bet, contract, className } = props
  const user = useUser()
  const tally = useTally(bet.id)
  const take = useContext(TakeOtherSideContext)
  // Read on showing. A failed write's checks are retried while a row shows
  // the bet, so the row stays registered as the page is hidden and shown.
  useEffect(() => store.show(bet.id, user?.id), [bet.id, user?.id])
  // Read again when the page is shown after a while.
  const shown = usePageShownCount()
  useEffect(() => {
    if (shown) store.refresh(bet.id)
  }, [shown])
  const yours = user?.id === bet.userId
  const opposite = bet.outcome === 'YES' ? 'NO' : bet.outcome === 'NO' ? 'YES' : undefined
  const canTake =
    !!take &&
    !!user &&
    !yours &&
    !!opposite &&
    bet.amount > 0 &&
    contract.outcomeType === 'BINARY' &&
    tradingAllowed(contract)
  return (
    <div className={clsx('mt-1.5 flex flex-wrap items-center gap-1', className)}>
      {BET_REACTION_TYPES.map((type) => {
        const count = tally?.counts[type] ?? 0
        const mine = tally?.mine === type
        if (yours && !count) return null
        return (
          <button
            key={type}
            type="button"
            disabled={yours || !user}
            aria-pressed={mine}
            aria-label={`${LABELS[type]}${count ? `, ${count}` : ''}`}
            onClick={() => store.toggle(bet.id, type)}
            className={clsx(
              'inline-flex h-7 min-w-8 items-center justify-center gap-0.5 rounded-full border-2 px-1.5 text-[13px] font-bold tabular-nums transition-colors',
              mine
                ? 'border-primary-700 bg-primary-100 text-primary-800'
                : count
                  ? 'border-ink-300 bg-canvas-0 text-ink-800'
                  : 'border-ink-200 text-ink-600 border-dashed opacity-70 hover:opacity-100'
            )}
          >
            <span aria-hidden>{BET_REACTIONS[type]}</span>
            {count > 0 && count}
          </button>
        )
      })}
      {canTake && take && opposite && (
        <button
          type="button"
          {...take.preloadProps}
          aria-haspopup="dialog"
          onClick={() => take.open(opposite)}
          className={clsx(
            'font-display sticker-press ml-auto inline-flex h-7 items-center whitespace-nowrap rounded-full border-2 px-2.5 text-[11px] font-extrabold uppercase tracking-wide text-white',
            opposite === 'YES'
              ? 'bg-teal-solid border-ink-1000 dark:border-ink-300'
              : 'bg-scarlet-solid border-ink-1000 dark:border-ink-300'
          )}
        >
          Take the other side
        </button>
      )}
    </div>
  )
}
