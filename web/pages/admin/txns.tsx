import { keyBy, pick, uniq } from 'lodash'
import Link from 'next/link'
import { useRouter } from 'next/router'

import type { DisplayUser } from 'common/api/user-types'
import { instanceTimezone } from 'common/instance-timezone'
import type { Txn } from 'common/txn'
import { adminOnly } from 'web/components/admin/admin-only'
import { AdminPage } from 'web/components/admin/admin-page'
import {
  readTxnFilters,
  TXN_PAGE_SIZE,
  txnFiltersQuery,
  txnRequest,
  type TxnFilters,
} from 'web/components/admin/txn-filters'
import { TxnFiltersBar } from 'web/components/admin/txn-filters-bar'
import { TxnTable, type TxnMarket } from 'web/components/admin/txn-table'
import { buttonClass } from 'web/components/buttons/button'
import { readTimezoneCookie } from 'web/lib/member-timezone'

type Props = {
  txns: Txn[]
  member: DisplayUser | null
  users: DisplayUser[]
  markets: TxnMarket[]
}

// The page renders the filtered list on the server, with the Members and
// markets its rows name. Days are the reader's, as dates are shown.
export const getServerSideProps = adminOnly<Props>(async (ctx, api) => {
  const filters = readTxnFilters(ctx.query)
  const timeZone = readTimezoneCookie(ctx.req.headers.cookie)?.timeZone ?? instanceTimezone()
  const [txns, member] = await Promise.all([
    api('txns', txnRequest(filters, timeZone)),
    filters.member
      ? api('user/by-id/:id/lite', { id: filters.member }).catch(() => null)
      : Promise.resolve(null),
  ])
  const userIds = uniq(
    txns.flatMap((t) => [
      ...(t.fromType === 'USER' ? [t.fromId] : []),
      ...(t.toType === 'USER' ? [t.toId] : []),
    ])
  )
  const contractIds = uniq(
    txns.flatMap((t) => [
      ...(t.fromType === 'CONTRACT' ? [t.fromId] : []),
      ...(t.toType === 'CONTRACT' ? [t.toId] : []),
      ...(typeof t.data?.contractId === 'string' ? [t.data.contractId as string] : []),
    ])
  )
  const [users, markets] = await Promise.all([
    userIds.length ? api('users/by-id', { ids: userIds }) : Promise.resolve([]),
    contractIds.length ? api('markets-by-ids', { ids: contractIds }) : Promise.resolve([]),
  ])
  return {
    props: {
      txns,
      member,
      // Only what a row shows: a whole market is far bigger. pick leaves out
      // a missing field, which the props couldn't carry as undefined.
      users: users.map((u) => pick(u, ['id', 'name', 'username', 'avatarUrl'])),
      markets: markets.map((c) => pick(c, ['id', 'question', 'slug', 'creatorUsername'])),
    },
  }
})

export default function TxnsPage(props: Props) {
  const { txns, member } = props
  const router = useRouter()
  const filters = readTxnFilters(router.query)
  const filtered = !!(filters.member || filters.kind || filters.from || filters.to)

  const go = (next: TxnFilters) =>
    router.push({ pathname: '/admin/txns', query: txnFiltersQuery(next) })
  const pageHref = (page: number) => ({
    pathname: '/admin/txns',
    query: txnFiltersQuery({ ...filters, page }),
  })

  return (
    <AdminPage
      title="Transactions"
      description="Every movement of mana, by member, kind and date."
      url="/admin/txns"
      trackPageView="admin transactions page"
      width="wide"
    >
      <p className="text-ink-700">Every movement of mana, newest first.</p>
      <TxnFiltersBar
        filters={filters}
        member={member}
        onChange={(change) => go({ ...filters, ...change, page: 0 })}
      />
      {txns.length ? (
        <TxnTable
          txns={txns}
          users={keyBy(props.users, 'id')}
          markets={keyBy(props.markets, 'id')}
          member={filters.member}
        />
      ) : (
        <p className="text-ink-700">
          {filters.page > 0
            ? 'No more transactions.'
            : filtered
              ? 'No transactions match these filters. Clear them, or widen the dates.'
              : 'No mana has moved yet.'}
        </p>
      )}
      {(filters.page > 0 || txns.length === TXN_PAGE_SIZE) && (
        <nav aria-label="Pages" className="flex items-center gap-3">
          {filters.page > 0 && (
            <Link
              href={pageHref(filters.page - 1)}
              prefetch={false}
              className={buttonClass('md', 'gray-outline')}
            >
              Newer
            </Link>
          )}
          <span className="text-ink-600 text-sm">Page {filters.page + 1}</span>
          {txns.length === TXN_PAGE_SIZE && (
            <Link
              href={pageHref(filters.page + 1)}
              prefetch={false}
              className={buttonClass('md', 'gray-outline')}
            >
              Older
            </Link>
          )}
        </nav>
      )}
    </AdminPage>
  )
}
