import { PauseIcon, PlayIcon } from '@heroicons/react/20/solid'
import Link from 'next/link'
import { useEffect, useState } from 'react'

import type { APIResponse } from 'common/api/schema'
import { contractPath } from 'common/contract'
import { formatMoney, formatPercent } from 'common/util/format'
import { MemberAvatar } from 'web/components/markets/member-avatar'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import { useDisplayUserById } from 'web/hooks/use-users'
import { api } from 'web/lib/api/api'
import { latestItems, resolverOf, resultVerb, type LatestItem } from './latest-items'

// How many of the Club's latest moves the ticker runs through.
const TICKER_COUNT = 8
// Who's here is read again this often while the page is shown.
const PRESENCE_MS = 60_000

/**
 * The Club's latest moves, scrolling by under Home's header like a stock
 * ticker, and who has the site open right now. Its activity is Home's
 * (useClubActivity), shared with Latest in the club.
 *
 * Pause holds it still, in this browser, until the Member plays it again;
 * the pointer or focus on it holds it too. Held still, or with reduced
 * motion, each move shows once and the line scrolls by hand (club.css).
 */
export function ClubTicker(props: { activity: APIResponse<'get-site-activity'> | undefined }) {
  const { activity } = props
  const visible = useIsPageVisible()
  const [paused, setPaused] = usePersistentLocalState(false, 'club-ticker-paused')
  const here = usePresence(visible)

  const items = activity ? latestItems(activity, TICKER_COUNT) : []
  if (!items.length) return null
  return (
    <section
      aria-label="Live in the club"
      className="sticker-sm mx-3 mt-2 flex items-center overflow-hidden sm:mx-0 lg:mt-6"
    >
      <span className="bg-scarlet-solid font-display flex shrink-0 items-center gap-1.5 self-stretch px-2.5 text-xs font-extrabold uppercase tracking-wider text-white">
        <span aria-hidden className="h-2 w-2 rounded-full bg-white" />
        Live
      </span>
      <div className="club-ticker min-w-0 flex-1" data-paused={paused || undefined}>
        {/* Twice over, so the line loops without a gap. */}
        <ul
          className="club-ticker-track flex w-max"
          style={{ ['--ticker-seconds' as string]: items.length * 6 + 's' }}
        >
          {[...items, ...items].map((item, i) => (
            <li
              key={item.id + '-' + i}
              aria-hidden={i >= items.length || undefined}
              data-copy={i >= items.length || undefined}
              className="flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-sm sm:h-8"
            >
              <TickerItem item={item} focusable={i < items.length} />
              <span aria-hidden className="text-ink-400 pl-3">
                ◆
              </span>
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        aria-label="Pause the ticker"
        aria-pressed={paused}
        title={paused ? 'Play the ticker' : 'Pause the ticker'}
        onClick={() => setPaused(!paused)}
        // With reduced motion it never moves, so there's nothing to pause.
        className="border-ink-200 text-ink-700 hover:text-primary-700 flex w-9 shrink-0 items-center justify-center self-stretch border-l-2 motion-reduce:hidden"
      >
        {paused ? (
          <PlayIcon aria-hidden className="h-4 w-4" />
        ) : (
          <PauseIcon aria-hidden className="h-4 w-4" />
        )}
      </button>
      {here.length > 1 && <HereNow ids={here} />}
    </section>
  )
}

function TickerItem(props: { item: LatestItem; focusable: boolean }) {
  const { item, focusable } = props
  const { contract } = item
  // A result names whoever resolved the market: the creator, or a Mod.
  const resolverId = resolverOf(item)
  const other = useDisplayUserById(item.kind === 'bet' ? item.bet.userId : resolverId)
  const name =
    item.kind === 'bet' || resolverId
      ? (other?.name ?? '')
      : item.kind === 'comment'
        ? item.comment.userName
        : contract.creatorName
  const did =
    item.kind === 'bet'
      ? item.bet.amount < 0
        ? `sold ${formatMoney(-item.bet.amount)}`
        : `bought ${formatMoney(item.bet.amount)}${contract.outcomeType === 'BINARY' ? ' ' + item.bet.outcome : ''}`
      : item.kind === 'comment'
        ? 'said something on'
        : item.kind === 'market'
          ? 'asked'
          : resultVerb(contract)
  const move =
    item.kind === 'bet' && contract.outcomeType === 'BINARY'
      ? item.bet.probAfter - item.bet.probBefore
      : 0
  return (
    <>
      <span className="text-ink-1000 font-bold">{name}</span>
      <span className="text-ink-700">{did}</span>
      <Link
        href={contractPath(contract)}
        prefetch={false}
        tabIndex={focusable ? undefined : -1}
        className="text-ink-1000 hover:text-primary-700 max-w-[16rem] truncate font-semibold"
      >
        {contract.question}
      </Link>
      {item.kind === 'result' && item.outcome && (
        <span className="text-ink-1000 font-bold">{item.outcome}</span>
      )}
      {item.kind === 'bet' && contract.outcomeType === 'BINARY' && (
        <span
          className={
            'font-display font-extrabold tabular-nums ' +
            (move >= 0 ? 'text-teal-700' : 'text-scarlet-700')
          }
        >
          {move >= 0 ? '▲' : '▼'}
          {formatPercent(item.bet.probAfter)}
        </span>
      )}
    </>
  )
}

/** The Members with the site open now, read while the page is shown. */
function usePresence(visible: boolean) {
  const [ids, setIds] = useState<string[]>([])
  useEffect(() => {
    if (!visible) return
    let current = true
    const read = () =>
      api('club-presence', {}).then(
        ({ userIds }) => {
          if (current) setIds(userIds)
        },
        () => {}
      )
    void read()
    const timer = setInterval(read, PRESENCE_MS)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [visible])
  return ids
}

function HereNow({ ids }: { ids: string[] }) {
  return (
    <span className="border-ink-200 flex h-9 shrink-0 items-center gap-1.5 border-l-2 px-2.5 text-xs font-bold">
      <span className="flex -space-x-1.5">
        {ids.slice(0, 3).map((id) => (
          <Face key={id} id={id} />
        ))}
      </span>
      <span className="text-ink-700 whitespace-nowrap">{ids.length} here</span>
    </span>
  )
}

function Face({ id }: { id: string }) {
  const user = useDisplayUserById(id)
  return (
    <MemberAvatar
      name={user?.name ?? '?'}
      id={id}
      url={user?.avatarUrl}
      className="ring-canvas-0 h-5 w-5 text-[10px] ring-2"
    />
  )
}
