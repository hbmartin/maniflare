import { ChevronDownIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'

import { clearAPIGetterCache } from 'client-common/hooks/use-api-getter'
import type { Bet } from 'common/bet'
import {
  formatChance,
  formatMoney,
  formatMoneyChange,
  formatNumber,
  getMoneyNumber,
  MINUS,
} from 'common/util/format'
import { DateTime } from 'web/components/widgets/date-time'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { api } from 'web/lib/api/api'
import {
  displayShares,
  isClosed,
  sideLabel,
  type BetRow,
  type Order,
  type Position,
} from './my-bets'
import styles from './my-bets.module.css'

export function BetListItem(props: {
  row: BetRow
  userId: string
  now: number
  onCancelled: (id: string) => void
}) {
  const { row, userId, now, onCancelled } = props
  const needsResult = row.type === 'market' && row.canResolve && !row.resolved && isClosed(row, now)
  return (
    <li data-market-id={row.id} className="py-4 wrap-anywhere">
      <div className="text-ink-600 mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="flex flex-wrap items-baseline gap-x-3">
          <Status row={row} now={now} />
          {'chance' in row && <Chance chance={row.chance} move={row.move} />}
        </span>
        {'username' in row && <span>@{row.username}</span>}
        {row.type === 'market' && row.unlisted && <span>Unlisted</span>}
      </div>
      <h2 className="text-ink-1000 text-lg font-semibold leading-tight tracking-tight sm:text-xl">
        <Link
          href={row.href}
          prefetch={false}
          className="hover:text-primary-700 block py-1 hover:underline motion-safe:transition-colors"
        >
          {row.question}
        </Link>
      </h2>
      {'answer' in row && row.answer && <p className="text-ink-700">{row.answer}</p>}
      {row.type === 'position' ? (
        <PositionDetails position={row} userId={userId} />
      ) : row.type === 'order' ? (
        <OrderDetails order={row} onCancelled={onCancelled} />
      ) : row.type === 'draft' || needsResult ? (
        <Link
          prefetch={false}
          href={row.href}
          className="text-primary-700 inline-flex min-h-11 items-center font-semibold hover:underline"
        >
          {needsResult ? 'Review and resolve' : 'Continue draft'}
        </Link>
      ) : null}
    </li>
  )
}

function Status({ row, now }: { row: BetRow; now: number }) {
  if (row.type === 'draft')
    return (
      <span>
        Draft · Saved <DateTime time={row.time} />
      </span>
    )
  if (row.type === 'order')
    return (
      <span>
        Buy {sideLabel(row.outcomeType, row.outcome)} ·{' '}
        {row.expiresAt ? (
          <>
            Expires <DateTime time={row.expiresAt} format="deadline" />
          </>
        ) : (
          'No expiry'
        )}
      </span>
    )
  if (row.type === 'market')
    return (
      <>
        <span
          className={clsx(
            !row.resolved && isClosed(row, now) && row.canResolve && 'text-primary-700 font-bold'
          )}
        >
          {row.resolved ? (
            'Resolved'
          ) : isClosed(row, now) ? (
            row.canResolve ? (
              'Needs result'
            ) : (
              'Closed'
            )
          ) : row.closeTime ? (
            <>
              Closes <DateTime time={row.closeTime} format="deadline" />
            </>
          ) : (
            'Open'
          )}
        </span>
        {row.canResolve && (
          <span>
            {row.traders} {row.traders === 1 ? 'trader' : 'traders'}
          </span>
        )}
      </>
    )
  if (row.status !== 'open')
    return (
      <span>
        {row.status === 'cancelled' ? 'Cancelled' : row.status === 'sold' ? 'Sold' : 'Resolved'} ·{' '}
        <DateTime time={row.time} />
      </span>
    )
  if (isClosed(row, now))
    return <span className="text-primary-700 font-semibold">Awaiting result</span>
  return (
    <span>
      {row.closeTime ? (
        <>
          Closes <DateTime time={row.closeTime} format="deadline" />
        </>
      ) : (
        'Open'
      )}
    </span>
  )
}

/** The Chance now, and its move over the last 24 hours: "62% · +4 pts 24h". */
function Chance({ chance, move }: { chance: number | null; move: number }) {
  if (chance == null) return null
  return (
    <span className="text-ink-800 font-semibold tabular-nums">
      {formatChance(chance)}
      <span className="sr-only"> chance</span>
      {move !== 0 && (
        <span className={clsx('ml-1.5', move > 0 ? 'text-teal-700' : 'text-scarlet-700')}>
          {move > 0 ? '+' : MINUS}
          {Math.abs(move)} pts<span className="sr-only"> over the last</span> 24h
        </span>
      )}
    </span>
  )
}

function sharesLabel(amount: number) {
  if (amount > 0 && amount < 0.01) return '<0.01 shares'
  return formatNumber(amount, { maximumFractionDigits: 2 }) + (amount === 1 ? ' share' : ' shares')
}

function PositionDetails({ position, userId }: { position: Position; userId: string }) {
  const { shares, spent, sold, payout, profit, status } = position
  const [expanded, setExpanded] = useState(false)
  const open = status === 'open'
  return (
    <>
      <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3">
        {shares.map(([side, amount]) => (
          <span key={side} className="text-ink-700 flex items-center gap-2 text-sm">
            <strong
              className={clsx(
                'rounded-md px-2 py-0.5',
                side === 'YES' ? 'bg-teal-50 text-teal-700' : 'bg-scarlet-50 text-scarlet-700'
              )}
            >
              {sideLabel(position.outcomeType, side)}
            </strong>
            {sharesLabel(amount)}
          </span>
        ))}
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((old) => !old)}
          className="text-primary-700 ml-auto flex min-h-11 items-center gap-1 text-sm font-semibold hover:underline"
        >
          {expanded ? 'Hide bets' : 'View bets'}
          <ChevronDownIcon
            className={clsx('h-4 w-4 motion-safe:transition-transform', expanded && 'rotate-180')}
            aria-hidden
          />
        </button>
      </div>
      <dl
        className={clsx(
          'bg-canvas-50 mt-1 grid gap-x-2 gap-y-3 rounded-xl px-3 py-2.5 sm:px-4',
          sold > 0 && status !== 'sold' ? 'grid-cols-2 @md:grid-cols-4' : 'grid-cols-3'
        )}
      >
        <Value name="Spent" amount={spent} />
        {sold > 0 && <Value name="Sold for" amount={sold} />}
        {status !== 'sold' && (
          <Value
            name={open ? 'Value now' : status === 'cancelled' ? 'Refund' : 'Payout'}
            amount={payout}
            signed={status === 'cancelled'}
          />
        )}
        <Value name="Profit" amount={profit} signed />
      </dl>
      {expanded && <Trades key={position.time} position={position} userId={userId} />}
    </>
  )
}

function Value({ name, amount, signed }: { name: string; amount: number; signed?: boolean }) {
  // Whole mana, as everywhere else; the colour follows what is shown.
  const sign = signed ? Math.sign(getMoneyNumber(amount)) : 0
  return (
    <div>
      <dt className="text-ink-600 text-sm">{name}</dt>
      <dd
        className={clsx(
          'font-bold tabular-nums leading-tight sm:text-lg',
          sign > 0 ? 'text-teal-700' : sign < 0 ? 'text-scarlet-700' : 'text-ink-900'
        )}
      >
        {signed ? formatMoneyChange(amount) : formatMoney(amount)}
      </dd>
    </div>
  )
}

function Trades({ position, userId }: { position: Position; userId: string }) {
  const [limit, setLimit] = useState(6)
  const { id: contractId, answerId } = position
  const { data, loading, error, refresh } = useAPIGetter(
    'bets',
    {
      userId,
      contractId,
      answerId: answerId ?? undefined,
      order: 'desc',
      limit: limit + 1,
    },
    undefined,
    'position-trades-' + userId + '-' + position.key
  )
  useEffect(
    () => () =>
      clearAPIGetterCache(
        'bets',
        (params) =>
          params.userId === userId &&
          params.contractId === contractId &&
          (params.answerId ?? null) === answerId
      ),
    [userId, contractId, answerId]
  )
  if (error)
    return (
      <div role="alert">
        Couldn’t load bets.{' '}
        <button type="button" className="min-h-11 underline" onClick={refresh}>
          Try again
        </button>
      </div>
    )
  if (!data) return <p role="status">Loading bets…</p>
  if (!data.length) return <p className="text-ink-600 pt-2">No bets to show.</p>
  return (
    <div className={clsx(styles.enter, 'text-sm')}>
      <ol className="divide-ink-100 divide-y">
        {data.slice(0, limit).map((bet) => (
          <li key={bet.id} className="flex flex-wrap items-baseline justify-between gap-x-2 py-2">
            <div>
              <div className="font-semibold">
                {tradeType(bet)} {sideLabel(position.outcomeType, bet.outcome)} ·{' '}
                {sharesLabel(Math.abs(displayShares(position.outcomeType, bet.shares)))}
              </div>
              <span className="text-ink-600">
                <DateTime time={bet.createdTime} format="date-time" />
              </span>
            </div>
            <span className="font-semibold tabular-nums">{formatMoney(Math.abs(bet.amount))}</span>
          </li>
        ))}
      </ol>
      {data.length > limit && (
        <button
          type="button"
          disabled={loading}
          className="text-primary-700 min-h-11 font-semibold hover:underline"
          onClick={() => setLimit((n) => n + 10)}
        >
          {loading ? 'Loading…' : 'Show older bets'}
        </button>
      )}
    </div>
  )
}

function tradeType(bet: Bet) {
  if (bet.isRedemption || bet.isAutoRedemption) return 'Redeemed'
  if (bet.isRebalance) return 'Rebalanced'
  if (bet.amount === 0 && bet.limitProb)
    return bet.isCancelled ? 'Cancelled limit order' : 'Unfilled limit order'
  return bet.amount < 0 ? 'Sold' : 'Bought'
}

function OrderDetails({ order, onCancelled }: { order: Order; onCancelled: (id: string) => void }) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const cancel = async () => {
    setBusy(true)
    setFailed(false)
    try {
      await api('bet/cancel/:betId', { betId: order.key })
      clearAPIGetterCache('get-user-limit-orders-with-contracts')
      onCancelled(order.key)
      toast.success('Limit order cancelled')
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }
  return (
    <>
      <dl className="bg-canvas-50 mt-3 grid grid-cols-3 gap-2 rounded-xl px-3 py-2.5 sm:px-4">
        <div>
          <dt className="text-ink-600 text-sm">
            {order.outcomeType === 'PSEUDO_NUMERIC' || order.outcomeType === 'STONK'
              ? 'Limit'
              : 'YES limit'}
          </dt>
          <dd className="font-bold leading-tight sm:text-lg">{order.limitText}</dd>
        </div>
        <Value name="Filled" amount={order.filled} />
        <Value name="Remaining" amount={order.remaining} />
      </dl>
      {confirm && (
        <p className="text-ink-700 mt-3">
          Cancel the unfilled portion? Any shares already bought stay yours.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-x-4 font-semibold">
        {confirm ? (
          <>
            <button
              type="button"
              disabled={busy}
              className="min-h-11"
              onClick={() => {
                setConfirm(false)
                setFailed(false)
              }}
            >
              Keep limit order
            </button>
            <button
              type="button"
              disabled={busy}
              className="text-scarlet-700 min-h-11"
              onClick={cancel}
            >
              {busy ? 'Cancelling…' : 'Confirm cancellation'}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="text-primary-700 min-h-11 hover:underline"
            onClick={() => setConfirm(true)}
          >
            Cancel limit order
          </button>
        )}
      </div>
      {failed && (
        <p className="text-scarlet-700" role="alert">
          Couldn’t cancel the limit order. Refresh to check its status, then try again.
        </p>
      )}
    </>
  )
}
