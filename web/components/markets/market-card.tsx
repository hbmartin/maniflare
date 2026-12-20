import clsx from 'clsx'
import Link from 'next/link'
import { type CSSProperties, memo, type ReactNode, useEffect, useRef, useState } from 'react'

import type { Answer } from 'common/answer'
import type { MarketRowDetails, RowFace } from 'common/api/market-row'
import { cardMarket, type CardChoice, type CardMarket } from 'common/api/market-card'
import { calledIt } from 'common/called-it'
import { type Contract, contractPath } from 'common/contract'
import { uploadedImagePath } from 'common/market-banner'
import { formatMoneyChange, formatPercent } from 'common/util/format'
import { DAY_MS } from 'common/util/time'
import { getAnswerColor } from 'web/components/charts/contract/answer-colors'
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
  market: Pick<Contract, 'isResolved'>,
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
  market: Contract | CardMarket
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
  /** The list's most traded market today: it wears a Hot tag. */
  hot?: boolean
}) {
  const {
    market: input,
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
  const market = 'value' in input ? input : cardMarket(input, answers)
  const variant = marketCardVariant(market, details, holding)
  const name = market.creatorName || market.creatorUsername
  const choices = market.value.kind === 'choices' ? market.value : undefined
  const traders = market.uniqueBettorCount ?? 0
  const closed = useHasPassed(market.closeTime ?? Number.MAX_SAFE_INTEGER)
  const isNew = !!details && !details.seen && !market.isResolved && !closed
  const position = details?.position
  const showMove =
    market.value.kind === 'chance' &&
    !market.isResolved &&
    !closed &&
    !!market.value.change &&
    (initialRenderTime ?? Date.now()) - market.createdTime >= DAY_MS
  const hot = props.hot && !closed && !showMove
  const titleClass = clsx(
    // Stretched over the card, so the whole card opens the market.
    "font-display text-ink-1000 group-hover:text-primary-700 block text-left text-[18px] font-bold leading-[1.18] tracking-[-0.02em] wrap-anywhere after:absolute after:inset-0 after:rounded-[18px] after:content-[''] focus-visible:outline-hidden focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary-500 sm:text-xl",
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
        'bg-canvas-0 border-ink-200 hover:border-primary-300 group relative flex min-h-[96px] min-w-0 items-start gap-2.5 rounded-2xl border px-3.5 py-3 sm:items-center sm:gap-4 sm:px-5 sm:py-4',
        selected && 'bg-primary-100!'
      )}
    >
      <Cover market={market} />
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
        {choices && <Choices choices={choices.choices} more={choices.more} />}
        <div className="text-ink-600 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm leading-5 sm:mt-2.5">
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
          {hot && (
            <Meta>
              <span className="text-scarlet-700 font-semibold">
                <span aria-hidden>🔥 Hot</span>
                <span className="sr-only">Most traded today</span>
              </span>
            </Meta>
          )}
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
      {!choices && <MarketValue market={market} showMove={showMove} />}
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
  market: Pick<Contract, 'resolution'>
  details: MarketRowDetails | undefined
  className?: string
}) {
  const { market, details, className } = props
  const position = details?.position
  const winner = details?.winner
  if (!position && !winner) return null
  const called =
    position?.invested !== undefined &&
    market.resolution !== 'CANCEL' &&
    calledIt({ invested: position.invested, profit: position.profit })
  return (
    <div
      className={clsx(
        'text-ink-800 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold leading-5',
        className
      )}
    >
      {called && (
        <span className="club-stamp club-slam mr-1 text-xs" data-side="CALLED">
          Called it
        </span>
      )}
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
function ResolvedBy(props: { market: Pick<Contract, 'resolverId' | 'creatorId'> }) {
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

/**
 * The leading answers, each a thick bar with its answer and Chance written
 * on it, filled to its Chance; the leader's fill is striped.
 */
function Choices({ choices, more = 0 }: { choices: CardChoice[]; more?: number }) {
  const lead = Math.max(...choices.map((c) => c.chance))
  return (
    <div className="mt-2 flex flex-col gap-1 text-[15px] leading-5 sm:mt-2.5 sm:gap-1.5">
      {choices.map(({ id, text, chance, index, isOther }) => (
        <div
          key={id}
          className="answer-bar"
          data-leader={chance === lead && chance > 0 ? '' : undefined}
          style={{ '--answer': getAnswerColor({ index, isOther }) } as CSSProperties}
        >
          <span
            aria-hidden
            className="answer-fill market-bar"
            style={{ transform: 'scaleX(' + chance + ')' }}
          />
          <span className="text-ink-1000 truncate font-semibold">{text}</span>
          <span className="font-display text-ink-1000 shrink-0 font-extrabold tabular-nums">
            {formatPercent(chance)}
          </span>
        </div>
      ))}
      {more > 0 && <span className="text-ink-600 text-sm">+{more} more</span>}
    </div>
  )
}

function MarketValue({ market, showMove }: { market: CardMarket; showMove: boolean }) {
  const { value } = market
  if (value.kind === 'label')
    return market.isResolved ? (
      <Stamp text={value.text} side={value.side} />
    ) : (
      <Label text={value.text} side={value.side} />
    )
  if (value.kind === 'choices') return null
  const { probability, change } = value
  const text = formatPercent(probability)
  return (
    <div className="flex w-16 shrink-0 flex-col items-center self-start sm:w-[76px] sm:self-center">
      <div className="bg-primary-50 text-ink-1000 flex w-full flex-col items-center justify-center rounded-xl px-1.5 py-1.5 leading-tight">
        <span className="font-display text-[22px] font-extrabold tabular-nums sm:text-[26px]">
          {text}
        </span>
        <span className="text-ink-700 text-xs font-semibold">Yes chance</span>
      </div>
      {showMove && (
        <span
          className={clsx(
            'mt-1 text-center text-xs font-semibold tabular-nums',
            change > 0 ? 'text-teal-700' : 'text-scarlet-700'
          )}
        >
          {change > 0 ? '+' : '−'}
          {Math.abs(change)} pts <span className="sr-only">over </span>24h
        </span>
      )}
    </div>
  )
}

/** A resolved market's outcome, stamped on its card. */
function Stamp({ text, side }: { text: string; side?: 'YES' | 'NO' }) {
  return (
    <span
      className={clsx(
        'club-stamp club-slam max-w-[34%] shrink-0 text-center wrap-anywhere',
        text.length > 8 ? 'text-sm' : 'text-xl',
        !side && 'text-ink-800'
      )}
      data-side={side}
    >
      {text}
    </span>
  )
}

/**
 * The market's cover: its photo if a Member uploaded one here, else its
 * emoji, the creator's pick or a guess from the question. The photo loads
 * as the card nears the screen, and the emoji stands in if it fails.
 */
function Cover({ market }: { market: CardMarket }) {
  const [failed, setFailed] = useState<string>()
  const image = useRef<HTMLImageElement>(null)
  const uploaded = uploadedImagePath(market.coverImageUrl)
  const photo = uploaded !== failed ? uploaded : undefined
  // A photo that failed before the page's script ran fired no error event.
  useEffect(() => {
    const img = image.current
    if (photo && img?.complete && img.naturalWidth === 0) setFailed(photo)
  }, [photo])
  return (
    <span
      aria-hidden
      className="bg-highlight-100 dark:bg-highlight-900/40 border-ink-1000 dark:border-ink-300 relative hidden h-9 w-9 shrink-0 place-items-center self-start overflow-hidden rounded-lg border text-xl min-[360px]:grid sm:h-12 sm:w-12 sm:text-[26px]"
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small, uploaded cover
        <img
          ref={image}
          alt=""
          src={photo}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(photo)}
          className="h-full w-full object-cover"
        />
      ) : (
        (market.coverEmoji ?? '🎲')
      )}
    </span>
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
