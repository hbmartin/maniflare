import Link from 'next/link'
import { useEffect } from 'react'

import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import type { APIResponse } from 'common/api/schema'
import { contractPath } from 'common/contract'
import { formatMoney } from 'common/util/format'
import { SectionHeading } from 'web/components/layout/section-heading'
import { MemberAvatar } from 'web/components/markets/member-avatar'
import { TimeText } from 'web/components/widgets/date-text'
import { usePageShownCount } from 'web/hooks/use-page-visible'
import { usePrivateUser } from 'web/hooks/use-user'
import { useDisplayUserById } from 'web/hooks/use-users'
import { api } from 'web/lib/api/api'
import { LATEST_COUNT, latestActivityParams, latestItems, type LatestItem } from './latest-items'
import { LatestSkeleton } from './latest-skeleton'

/**
 * Latest in the club, after Home's fifth market: the three newest Activity
 * items, and a link to the rest at /club. Hidden when the Club has none. The
 * page renders with them; they're read again once the Member's blocks have
 * loaded, and when the page is shown again.
 */
export function LatestInClub(props: { rendered?: APIResponse<'get-site-activity'> }) {
  const privateUser = usePrivateUser()
  const shown = usePageShownCount()
  const [activity, setActivity] = usePersistentInMemoryState<
    APIResponse<'get-site-activity'> | undefined
  >(props.rendered, 'home-club-latest')
  const params = JSON.stringify(latestActivityParams(privateUser ?? undefined))
  // The server left out what the Member blocked: until the browser knows
  // their blocks too, what it rendered stands.
  const waitForBlocks = privateUser === undefined && activity !== undefined
  useEffect(() => {
    if (waitForBlocks) return
    let current = true
    api('get-site-activity', JSON.parse(params)).then(
      (data) => {
        if (current) setActivity(data)
      },
      (error) => console.error('Could not load the club’s latest', error)
    )
    return () => {
      current = false
    }
  }, [params, waitForBlocks, shown, setActivity])

  if (!activity) return <LatestSkeleton />
  const items = latestItems(activity, LATEST_COUNT)
  if (!items.length) return null
  return (
    <section
      aria-labelledby="club-latest-title"
      className="bg-canvas-0 border-ink-200 rounded-2xl border px-4 py-3"
    >
      <SectionHeading
        id="club-latest-title"
        end={
          <Link
            href="/club"
            prefetch={false}
            aria-label="See all club activity"
            className="text-primary-700 inline-flex min-h-11 items-center text-sm font-semibold"
          >
            See all
          </Link>
        }
      >
        Latest in the club
      </SectionHeading>
      <ul>
        {items.map((item) => (
          <li key={item.id} className="flex min-h-11 items-start gap-2 py-1.5 text-sm leading-5">
            <Item item={item} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function Item({ item }: { item: LatestItem }) {
  const { contract } = item
  // A result names whoever resolved the market: the creator, or a Mod.
  const resolverId =
    item.kind === 'result' && contract.resolverId && contract.resolverId !== contract.creatorId
      ? contract.resolverId
      : undefined
  const other = useDisplayUserById(item.kind === 'bet' ? item.bet.userId : resolverId)
  const who =
    item.kind === 'bet'
      ? { id: item.bet.userId, name: other?.name ?? '', url: other?.avatarUrl }
      : item.kind === 'comment'
        ? { id: item.comment.userId, name: item.comment.userName, url: item.comment.userAvatarUrl }
        : resolverId
          ? { id: resolverId, name: other?.name ?? '', url: other?.avatarUrl }
          : { id: contract.creatorId, name: contract.creatorName, url: contract.creatorAvatarUrl }
  const did =
    item.kind === 'comment'
      ? 'commented on'
      : item.kind === 'market'
        ? 'created'
        : item.kind === 'result'
          ? contract.resolution === 'CANCEL'
            ? 'cancelled'
            : 'resolved'
          : betWords(item.bet.amount, contract.outcomeType === 'BINARY' ? item.bet.outcome : '')
  return (
    <>
      <MemberAvatar
        name={who.name || '?'}
        id={who.id}
        url={who.url}
        className="mt-0.5 h-6 w-6 text-xs"
      />
      <p className="text-ink-700 min-w-0 flex-1 wrap-anywhere">
        <span className="text-ink-1000 font-semibold">{who.name}</span> {did}{' '}
        <Link
          href={contractPath(contract)}
          prefetch={false}
          className="text-ink-1000 hover:text-primary-700 font-semibold"
        >
          {contract.question}
        </Link>
        {item.kind === 'result' && item.outcome && <> {item.outcome}</>}
        <span className="text-ink-600">
          {' · '}
          <TimeText time={item.time} />
        </span>
      </p>
    </>
  )
}

// "bet Ṁ20 YES on", or for a sale, "sold Ṁ20 of YES on".
const betWords = (amount: number, outcome: string) =>
  amount < 0
    ? `sold ${formatMoney(-amount)}${outcome ? ' of ' + outcome : ''} on`
    : `bet ${formatMoney(amount)}${outcome ? ' ' + outcome : ''} on`
