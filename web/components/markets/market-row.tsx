import clsx from 'clsx'
import Link from 'next/link'
import { memo } from 'react'

import type { MarketRowDetails, RowFace } from 'common/api/market-row'
import { getAnswerProbability, getDisplayProbability } from 'common/calculate'
import { clampChange, Contract, contractPath, MultiContract } from 'common/contract'
import { getFormattedMappedValue } from 'common/pseudo-numeric'
import { formatMoney, formatMoneyChange, formatPercent } from 'common/util/format'
import { DAY_MS } from 'common/util/time'
import { TimeText, useHasPassed } from 'web/components/widgets/date-text'
import { useLiveContract } from 'web/hooks/use-contract'
import { useHasContractMetrics } from 'web/hooks/use-has-contract-metrics'
import { MemberAvatar } from './member-avatar'
import { positionWords, resultWords } from './row-words'

export const MarketRow = memo(function MarketRow(props: { contract: Contract }) {
  const market = useLiveContract(props.contract)
  const holding = useHasContractMetrics(market.id)
  return <MarketRowView market={market} holding={holding} />
})

/**
 * One Market in a list (decision Q23): its question and Chance with the
 * day's move, when it closes, its traders and comments, its latest bettors,
 * and the Member's Position in words. A dot marks an open market the Member
 * hasn't opened. Resolved, it gives the outcome, the Member's result and the
 * biggest winner.
 */
export const MarketRowView = memo(function MarketRowView(props: {
  market: Contract
  holding: boolean
  details?: MarketRowDetails
  initialRenderTime?: number
  onFocus?: () => void
}) {
  const { market, holding, details, initialRenderTime, onFocus } = props
  const name = market.creatorName || market.creatorUsername
  const choices =
    market.outcomeType === 'MULTIPLE_CHOICE' &&
    !market.isResolved &&
    market.answers?.some((answer) => !answer.resolution)
  const traders = market.uniqueBettorCount ?? 0
  const closed = useHasPassed(market.closeTime ?? Number.MAX_SAFE_INTEGER)
  const isNew = !!details && !details.seen && !market.isResolved && !closed
  const position = details?.position
  return (
    <li data-market-id={market.id}>
      <Link
        href={contractPath(market)}
        prefetch={false}
        onFocus={onFocus}
        className="group hover:bg-primary-50 focus-visible:bg-primary-50 focus-visible:outline-primary-500 flex min-h-[100px] items-center gap-3 px-4 py-3.5 transition-colors focus-visible:outline-solid focus-visible:-outline-offset-2 sm:gap-6 sm:px-6 sm:py-5"
      >
        <div className="min-w-0 flex-1">
          <span className="text-ink-1000 group-hover:text-primary-700 block text-[18px] font-semibold leading-[1.23] tracking-[-0.012em] wrap-anywhere sm:text-xl">
            {isNew && (
              <>
                <span
                  aria-hidden
                  data-new-to-you
                  className="bg-primary-500 mb-0.5 mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle"
                />
                <span className="sr-only">New to you: </span>
              </>
            )}
            {market.question}
          </span>
          {!!choices && <TopChoices market={market} />}
          <div className="text-ink-600 mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-5">
            <span className="inline-flex min-w-0 max-w-[40%] items-center gap-1.5">
              <MemberAvatar name={name} url={market.creatorAvatarUrl} className="h-5 w-5 text-xs" />
              <span className="truncate">{name}</span>
            </span>
            {market.isResolved ? (
              <span className="whitespace-nowrap">
                <Dot />
                Resolved{' '}
                {!!market.resolutionTime && <TimeText time={market.resolutionTime} format="past" />}
              </span>
            ) : market.closeTime ? (
              <span className="whitespace-nowrap">
                <Dot />
                {closed ? 'Closed' : 'Closes'}{' '}
                <TimeText time={market.closeTime} format={closed ? 'date' : 'deadline'} />
              </span>
            ) : null}
            {market.mechanism !== 'none' && (
              <span className="inline-flex items-center whitespace-nowrap">
                <Dot />
                {!!details?.bettors.length && <Faces faces={details.bettors} />}
                {traders} {traders === 1 ? 'trader' : 'traders'}
              </span>
            )}
            {!!details?.comments && (
              <span className="whitespace-nowrap">
                <Dot />
                {details.comments} {details.comments === 1 ? 'comment' : 'comments'}
              </span>
            )}
            {market.visibility !== 'public' && <span>Unlisted</span>}
          </div>
          {market.isResolved ? (
            (position || details?.winner) && (
              <div className="text-ink-800 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold leading-5">
                {position && <span>{resultWords(position, market.resolution === 'CANCEL')}</span>}
                {details?.winner && (
                  <span className="inline-flex items-center gap-1.5">
                    {position && <Dot />}
                    Biggest winner
                    <MemberAvatar
                      name={details.winner.name}
                      url={details.winner.avatarUrl}
                      className="h-5 w-5 text-xs"
                    />
                    {details.winner.name} {formatMoneyChange(details.winner.profit)}
                  </span>
                )}
              </div>
            )
          ) : position ? (
            <p className="text-primary-700 mt-1.5 text-sm font-semibold leading-5">
              {positionWords(position)}
            </p>
          ) : (
            holding &&
            !details && (
              <p className="text-primary-700 mt-1.5 text-sm font-semibold leading-5">
                You hold shares
              </p>
            )
          )}
        </div>
        {!choices && <MarketValue market={market} initialRenderTime={initialRenderTime} />}
      </Link>
    </li>
  )
})

function Dot() {
  return (
    <span aria-hidden className="text-ink-400 mr-2">
      ·
    </span>
  )
}

/** The latest bettors, overlapping, each ringed in the side they hold. */
function Faces({ faces }: { faces: RowFace[] }) {
  return (
    <span className="mr-1.5 inline-flex -space-x-1.5">
      {faces.map((face, i) => (
        <MemberAvatar
          key={i}
          name={face.name}
          url={face.avatarUrl}
          className={clsx(
            'h-5 w-5 text-[10px] ring-2',
            face.side === 'YES'
              ? 'ring-teal-600'
              : face.side === 'NO'
                ? 'ring-scarlet-600'
                : 'ring-canvas-0'
          )}
        />
      ))}
      <span className="sr-only">
        {'Latest: ' +
          faces
            .map((f) => f.name + (f.side ? ` (${f.side === 'YES' ? 'Yes' : 'No'})` : ''))
            .join(', ') +
          '. '}
      </span>
    </span>
  )
}

function TopChoices({ market }: { market: MultiContract }) {
  const open = market.answers
    .filter((a) => !a.resolution)
    .map((a) => ({
      id: a.id,
      text: a.shortText || a.text,
      chance: getAnswerProbability(market, a.id),
    }))
    .sort((a, b) => b.chance - a.chance)
  const leaders = open.slice(0, 2)
  const more = open.length - leaders.length
  return (
    <div className="mt-2 grid grid-cols-[minmax(0,1fr)_26%_auto] items-center gap-x-3 gap-y-1 text-[15px] leading-5 sm:grid-cols-[minmax(0,1fr)_48%_auto]">
      {leaders.map(({ id, text, chance }, index) => (
        <div key={id} className="contents">
          <span className="text-ink-800 truncate">{text}</span>
          <span aria-hidden className="bg-ink-100 h-1.5 overflow-hidden rounded-full">
            <span
              className={clsx(
                'market-bar block h-full rounded-full',
                index ? 'bg-sky-500' : 'bg-primary-500'
              )}
              style={{ transform: 'scaleX(' + chance + ')' }}
            />
          </span>
          <span className="text-ink-900 text-right font-semibold tabular-nums">
            {formatPercent(chance)}
          </span>
        </div>
      ))}
      {more > 0 && <span className="text-ink-600 col-span-3 text-sm">+{more} more</span>}
    </div>
  )
}

function MarketValue({
  market,
  initialRenderTime,
}: {
  market: Contract
  initialRenderTime?: number
}) {
  if (market.resolution === 'CANCEL') return <Label text="Canceled" />
  if (market.outcomeType === 'BINARY' || market.outcomeType === 'STONK') {
    if (market.resolution === 'YES' || market.resolution === 'NO')
      return <Label text={market.resolution} />
    const probability = getDisplayProbability(market)
    const change = Math.round(100 * clampChange(probability, market.probChanges?.day ?? 0))
    return (
      <div className="flex w-[64px] shrink-0 flex-col items-center sm:w-[76px]">
        <div className="market-chance text-primary-700 relative grid h-[62px] w-[62px] place-items-center text-[19px] font-bold tracking-tight tabular-nums sm:h-[68px] sm:w-[68px] sm:text-[21px]">
          <svg
            className="absolute inset-0 h-full w-full -rotate-90"
            viewBox="0 0 64 64"
            aria-hidden
            fill="none"
            strokeWidth="4"
          >
            <circle cx="32" cy="32" r="29" className="stroke-primary-100" />
            <circle
              cx="32"
              cy="32"
              r="29"
              pathLength="100"
              strokeLinecap="round"
              className="stroke-primary-500"
              strokeDasharray={100 * probability + ' 100'}
            />
          </svg>
          <span className="sr-only">Chance of Yes </span>
          <span className={clsx(formatPercent(probability).length > 4 && 'text-base')}>
            {formatPercent(probability)}
          </span>
        </div>
        {!market.isResolved &&
          !!change &&
          (initialRenderTime ?? Date.now()) - market.createdTime >= DAY_MS && (
            <span className="text-ink-600 mt-0.5 text-xs font-semibold tabular-nums">
              {change > 0 ? '+' : '−'}
              {Math.abs(change)} pts <span className="sr-only">over </span>24h
            </span>
          )}
      </div>
    )
  }
  if (market.outcomeType === 'PSEUDO_NUMERIC')
    return <Label text={getFormattedMappedValue(market, getDisplayProbability(market))} />
  if (market.outcomeType === 'BOUNTIED_QUESTION')
    return <Label text={formatMoney(market.bountyLeft) + ' left'} />
  if (market.outcomeType === 'POLL') return <Label text="Poll" />
  if (market.isResolved && 'answers' in market) {
    const winner = market.answers.find((a) => a.id === market.resolution)
    if (winner) return <Label text={winner.text} />
  }
  return (
    <Label
      text={
        market.outcomeType === 'DATE'
          ? 'Date'
          : market.outcomeType === 'MULTIPLE_CHOICE'
            ? 'Choice'
            : 'Numeric'
      }
    />
  )
}

function Label({ text }: { text: string }) {
  return (
    <span className="text-primary-700 max-w-[30%] text-right text-base font-bold wrap-anywhere">
      {text}
    </span>
  )
}
