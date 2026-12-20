import clsx from 'clsx'
import { useEffect, useState, useSyncExternalStore } from 'react'

import type { Bet } from 'common/bet'
import type { BinaryContract, MarketContract } from 'common/contract'
import { tradingAllowed } from 'common/contract'
import { BET_REACTIONS, BET_REACTION_TYPES, type BetReactionType } from 'common/reaction'
import { LazyBetDialog, preloadBetDialogProps } from 'web/components/bet/lazy-bet-dialog'
import { useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'

// Reactions on bets (common/reaction): each Member may leave one emoji on
// someone else's bet. The bets shown together are read in one request.

type Tally = { counts: Partial<Record<BetReactionType, number>>; mine?: BetReactionType }
const tallies = new Map<string, Tally>()
const listeners = new Set<() => void>()
let pending = new Set<string>()
let timer: ReturnType<typeof setTimeout> | undefined
let me: string | undefined
// A new snapshot on each change, so React sees one.
let version = 0

const notify = () => {
  version++
  for (const l of listeners) l()
}

function request(betId: string, userId: string | undefined) {
  me = userId
  if (tallies.has(betId)) return
  pending.add(betId)
  timer ??= setTimeout(() => {
    const ids = [...pending]
    pending = new Set()
    timer = undefined
    api('comment-reactions', { contentIds: ids, contentType: 'bet' }).then(
      (rows) => {
        for (const id of ids) tallies.set(id, { counts: {} })
        for (const row of rows) {
          const type = row.reaction_type as BetReactionType
          const tally = tallies.get(row.content_id)
          if (!tally || !(type in BET_REACTIONS)) continue
          tally.counts[type] = (tally.counts[type] ?? 0) + 1
          if (row.user_id === me) tally.mine = type
        }
        notify()
      },
      () => {}
    )
  }, 40)
}

function useTally(betId: string) {
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => version,
    () => 0
  )
  return tallies.get(betId)
}

/** Sets or clears the Member's emoji on a bet, at once on screen. */
function react(betId: string, type: BetReactionType) {
  const tally = tallies.get(betId) ?? { counts: {} }
  const counts = { ...tally.counts }
  const remove = tally.mine === type
  if (tally.mine) counts[tally.mine] = Math.max(0, (counts[tally.mine] ?? 1) - 1)
  if (!remove) counts[type] = (counts[type] ?? 0) + 1
  tallies.set(betId, { counts, mine: remove ? undefined : type })
  notify()
  api('react', { contentId: betId, contentType: 'bet', reactionType: type, remove }).catch(() => {
    tallies.set(betId, tally)
    notify()
  })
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
  const [taking, setTaking] = useState(false)
  useEffect(() => request(bet.id, user?.id), [bet.id, user?.id])
  const yours = user?.id === bet.userId
  const opposite = bet.outcome === 'YES' ? 'NO' : bet.outcome === 'NO' ? 'YES' : undefined
  const canTake =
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
            onClick={() => react(bet.id, type)}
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
      {canTake && (
        <button
          type="button"
          {...preloadBetDialogProps}
          onClick={() => setTaking(true)}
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
      {taking && opposite && (
        <LazyBetDialog
          contract={contract as BinaryContract}
          open
          setOpen={setTaking}
          trackingLocation="take the other side"
          initialOutcome={opposite}
        />
      )}
    </div>
  )
}
