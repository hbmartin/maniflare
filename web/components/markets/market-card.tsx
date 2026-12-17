import clsx from 'clsx'
import Link from 'next/link'
import { memo, type ReactNode } from 'react'

import type { Answer } from 'common/answer'
import type { MarketRowDetails, RowFace } from 'common/api/market-row'
import { getAnswerProbability, getDisplayProbability } from 'common/calculate'
import { clampChange, Contract, contractPath, MultiContract } from 'common/contract'
import { getFormattedMappedValue } from 'common/pseudo-numeric'
import { formatMoney, formatMoneyChange, formatPercent } from 'common/util/format'
import { DAY_MS } from 'common/util/time'
import { getAnswerColor } from 'web/components/charts/contract/answer-colors'
import { severalAnswersText } from 'web/components/contract/market-results'
import { useDisplayUserById } from 'web/hooks/use-users'
import { TimeText, useHasPassed } from 'web/components/widgets/date-text'
import { MemberAvatar } from './member-avatar'
import { positionWords, resultWords } from './row-words'

/**
 * The card's three looks (decision Q27): `compact`, a market on its own;
 * `position`, with the Member's Position in words; `resolved`, with the
 * outcome, the Member's result and the biggest winner.
 */
type MarketCardVariant = 'compact' | 'position' | 'resolved'

export const marketCardVariant = (
  market: Contract,
  details: MarketRowDetails | undefined,
  holding: boolean
): MarketCardVariant =>
  market.isResolved ? 'resolved' : details?.position || holding ? 'position' : 'compact'

/**
 * One Market in a list, wherever markets are listed: Home, a profile's
 * Markets, a topic, search results and the Club's activity (decisions Q23,
 * Q27). Its question and Chance with the day's move, when it closes, its
 * traders and comments, its latest bettors. A dot marks an open market the
 * Member hasn't opened.
 *
 * The question is the card's one link, stretched over the whole card;
 * `actions` sit beside it, never inside it. With `onSelect`, picking the
 * card selects the market instead of opening it.
 */
export const MarketCard = memo(function MarketCard(props: {
  market: Contract
  holding: boolean
  details?: MarketRowDetails
  /** Buttons beside the question, outside its link. */
  actions?: ReactNode
  /** Shown instead of the two leading answers: the answers a search matched. */
  answers?: Answer[]
  /** The creator's list of their own markets has no need to name them. */
  hideCreator?: boolean
  onSelect?: () => void
  selected?: boolean
  initialRenderTime?: number
  onFocus?: () => void
  onOpen?: () => void
}) {
  const {
    market,
    holding,
    details,
    actions,
    answers,
    hideCreator,
    onSelect,
    selected,
    initialRenderTime,
    onFocus,
    onOpen,
  } = props
  const variant = marketCardVariant(market, details, holding)
  const name = market.creatorName || market.creatorUsername
  const choices =
    market.outcomeType === 'MULTIPLE_CHOICE' &&
    !market.isResolved &&
    market.answers?.some((answer) => !answer.resolution)
  const traders = market.uniqueBettorCount ?? 0
  const closed = useHasPassed(market.closeTime ?? Number.MAX_SAFE_INTEGER)
  const isNew = !!details && !details.seen && !market.isResolved && !closed
  const position = details?.position
  const titleClass = clsx(
    // Stretched over the card, so the whole card opens the market.
    "text-ink-1000 group-hover:text-primary-700 block text-left text-[18px] font-semibold leading-[1.23] tracking-[-0.012em] wrap-anywhere after:absolute after:inset-0 after:content-[''] focus-visible:outline-hidden focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary-500 sm:text-xl",
    market.visibility !== 'public' && 'text-ink-700'
  )
  const title = (
    <>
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
    </>
  )
  return (
    <li
      data-market-id={market.id}
      data-variant={variant}
      className={clsx(
        // It lifts under the pointer and sinks when pressed (decision Q34).
        'motion-lift group relative flex min-h-[100px] items-center gap-3 px-4 py-3.5 sm:gap-6 sm:px-6 sm:py-5',
        selected
          ? 'bg-primary-100'
          : 'bg-canvas-0 hover:bg-primary-50 has-[:focus-visible]:bg-primary-50'
      )}
    >
      <div className="min-w-0 flex-1">
        {onSelect ? (
          <button
            type="button"
            aria-pressed={!!selected}
            onClick={onSelect}
            onFocus={onFocus}
            className={titleClass}
          >
            {title}
          </button>
        ) : (
          <Link
            href={contractPath(market)}
            prefetch={false}
            onFocus={onFocus}
            onClick={onOpen}
            className={titleClass}
          >
            {title}
          </Link>
        )}
        {answers?.length ? (
          <Choices choices={answers.map((a) => choiceOf(market as MultiContract, a))} />
        ) : (
          !!choices && <TopChoices market={market} />
        )}
        <div className="text-ink-600 mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-5">
          {!hideCreator && (
            <span className="inline-flex min-w-0 max-w-[40%] items-center gap-1.5">
              <MemberAvatar
                name={name}
                id={market.creatorId}
                url={market.creatorAvatarUrl}
                className="h-5 w-5 text-xs"
              />
              <span className="truncate">{name}</span>
            </span>
          )}
          {market.isResolved ? (
            <Meta first={hideCreator}>
              Resolved <ResolvedBy market={market} />
              {!!market.resolutionTime && <TimeText time={market.resolutionTime} format="past" />}
            </Meta>
          ) : market.closeTime ? (
            <Meta first={hideCreator}>
              {closed ? 'Closed' : 'Closes'}{' '}
              <TimeText time={market.closeTime} format={closed ? 'date' : 'deadline'} />
            </Meta>
          ) : null}
          {market.mechanism !== 'none' && (
            <Meta className="inline-flex items-center">
              {!!details?.bettors.length && <Faces faces={details.bettors} />}
              {traders} {traders === 1 ? 'trader' : 'traders'}
            </Meta>
          )}
          {!!details?.comments && (
            <Meta>
              {details.comments} {details.comments === 1 ? 'comment' : 'comments'}
            </Meta>
          )}
          {market.visibility !== 'public' && <Meta>Unlisted</Meta>}
        </div>
        {variant === 'resolved' ? (
          <MarketResult market={market} details={details} className="mt-1.5" />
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
      {!choices && !answers?.length && (
        <MarketValue market={market} initialRenderTime={initialRenderTime} />
      )}
      {actions && (
        // Above the stretched link, so its buttons are pressed, not the card.
        <div className="relative z-10 flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </li>
  )
})

/**
 * What a resolved Market came to, in a line: the Member's result and the
 * biggest winner. The compact results card in lists and in the Club's
 * activity (decision Q41).
 */
export function MarketResult(props: {
  market: Contract
  details: MarketRowDetails | undefined
  className?: string
}) {
  const { market, details, className } = props
  const position = details?.position
  const winner = details?.winner
  if (!position && !winner) return null
  return (
    <div
      className={clsx(
        'text-ink-800 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold leading-5',
        className
      )}
    >
      {position && <span>{resultWords(position, market.resolution === 'CANCEL')}</span>}
      {winner && (
        <span className="inline-flex items-center gap-1.5">
          {position && <Dot />}
          Biggest winner
          <MemberAvatar name={winner.name} url={winner.avatarUrl} className="h-5 w-5 text-xs" />
          {winner.name} {formatMoneyChange(winner.profit)}
        </span>
      )}
    </div>
  )
}

// "by Bob ", when someone other than the creator resolved it: a Mod, an
// Admin, or the Club for a creator who left. The creator is named already.
function ResolvedBy(props: { market: Contract }) {
  const { resolverId, creatorId } = props.market
  const other = resolverId && resolverId !== creatorId ? resolverId : undefined
  const resolver = useDisplayUserById(other)
  if (!other || !resolver) return null
  return <>by {resolver.name} </>
}

function Meta(props: { children: ReactNode; first?: boolean; className?: string }) {
  return (
    <span className={clsx('whitespace-nowrap', props.className)}>
      {!props.first && <Dot />}
      {props.children}
    </span>
  )
}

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

type Choice = { id: string; text: string; chance: number; color: string }

const choiceOf = (market: MultiContract, answer: Answer): Choice => ({
  id: answer.id,
  text: answer.shortText || answer.text,
  chance: getAnswerProbability(market, answer.id),
  color: getAnswerColor(answer),
})

/** The two leading answers, and how many more there are. */
function TopChoices({ market }: { market: MultiContract }) {
  const open = market.answers
    .filter((a) => !a.resolution)
    .map((a) => choiceOf(market, a))
    .sort((a, b) => b.chance - a.chance)
  const leaders = open.slice(0, 2)
  return <Choices choices={leaders} more={open.length - leaders.length} />
}

function Choices({ choices, more = 0 }: { choices: Choice[]; more?: number }) {
  return (
    <div className="mt-2 grid grid-cols-[minmax(0,1fr)_26%_auto] items-center gap-x-3 gap-y-1 text-[15px] leading-5 sm:grid-cols-[minmax(0,1fr)_48%_auto]">
      {choices.map(({ id, text, chance, color }) => (
        <div key={id} className="contents">
          <span className="text-ink-800 truncate">{text}</span>
          <span aria-hidden className="bg-ink-100 h-1.5 overflow-hidden rounded-full">
            <span
              className="market-bar block h-full rounded-full"
              style={{ transform: 'scaleX(' + chance + ')', backgroundColor: color }}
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
      return <Label text={market.resolution} side={market.resolution} />
    const probability = getDisplayProbability(market)
    const change = Math.round(100 * clampChange(probability, market.probChanges?.day ?? 0))
    return (
      <div className="flex w-[64px] shrink-0 flex-col items-center sm:w-[76px]">
        {/* Positioned, so it sits over the card's link: clicks go through
            to the link. */}
        <div className="market-chance text-primary-700 pointer-events-none relative grid h-[62px] w-[62px] place-items-center text-[19px] font-bold tracking-tight tabular-nums sm:h-[68px] sm:w-[68px] sm:text-[21px]">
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
    if (winner) return <Label text={winner.isOther ? 'Other' : winner.text} />
    // Weighted, or each answer resolved on its own: the answers, not a kind.
    const several = severalAnswersText(market, 2)
    if (several) return <Label text={several} />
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

/** The outcome, or what kind of market it is. Yes and No in their colours, at equal weight. */
function Label({ text, side }: { text: string; side?: 'YES' | 'NO' }) {
  return (
    <span
      className={clsx(
        'max-w-[30%] text-right text-base font-bold wrap-anywhere',
        side === 'YES' ? 'text-teal-700' : side === 'NO' ? 'text-scarlet-700' : 'text-primary-700'
      )}
    >
      {text}
    </span>
  )
}
