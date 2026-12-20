import Link from 'next/link'

import type { APIResponse } from 'common/api/schema'
import { contractPath } from 'common/contract'
import { formatMoney } from 'common/util/format'
import { SectionHeading } from 'web/components/layout/section-heading'
import { MemberAvatar } from 'web/components/markets/member-avatar'
import { TimeText } from 'web/components/widgets/date-text'
import { useDisplayUserById } from 'web/hooks/use-users'
import { LATEST_COUNT, latestItems, resultVerb, resolverOf, type LatestItem } from './latest-items'
import { LatestSkeleton } from './latest-skeleton'

/**
 * Latest in the club, after Home's fifth market: the three newest Activity
 * items, and a link to the rest at /club. Hidden when the Club has none. Its
 * activity is Home's (useClubActivity), shared with the ticker.
 */
export function LatestInClub(props: { activity: APIResponse<'get-site-activity'> | undefined }) {
  const { activity } = props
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
  const resolverId = resolverOf(item)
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
          ? resultVerb(contract)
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
