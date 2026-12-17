import Link from 'next/link'

import type { DisplayUser } from 'common/api/user-types'
import { contractPath } from 'common/contract'
import type { Txn } from 'common/txn'
import { formatMoneyChange } from 'common/util/format'
import { CopyId } from 'web/components/admin/copy-id'
import { txnKindLabel } from 'web/components/admin/txn-kinds'
import { Avatar } from 'web/components/widgets/avatar'
import { DateTime } from 'web/components/widgets/date-time'
import { Table } from 'web/components/widgets/table'

export type TxnMarket = { id: string; question: string; slug: string; creatorUsername: string }

type Side = { type: Txn['fromType']; id: string }

/**
 * Which Member a transaction is about, and the other side: the filtered
 * Member, or else the Member who received it, or else the one who paid.
 * `sign` is + when the Member received it.
 */
export function txnSides(txn: Txn, member?: string) {
  const from: Side = { type: txn.fromType, id: txn.fromId }
  const to: Side = { type: txn.toType, id: txn.toId }
  const received = member ? txn.toId === member : txn.toType === 'USER' || txn.fromType !== 'USER'
  return received
    ? { lead: to, other: from, sign: 1 as const }
    : { lead: from, other: to, sign: -1 as const }
}

/**
 * Transactions, newest first: the Member and what kind each is lead, then
 * the amount, the other side and when; the ID last, to copy.
 */
export function TxnTable(props: {
  txns: Txn[]
  users: Record<string, DisplayUser>
  markets: Record<string, TxnMarket>
  member?: string
}) {
  const { txns, users, markets, member } = props
  return (
    <div className="overflow-x-auto">
      <Table>
        <thead>
          <tr>
            <th>Member</th>
            <th>Kind</th>
            <th className="text-right">Amount</th>
            <th>With</th>
            <th>When</th>
            <th>ID</th>
          </tr>
        </thead>
        <tbody>
          {txns.map((txn) => {
            const { lead, other, sign } = txnSides(txn, member)
            const contractId = txn.data?.contractId as string | undefined
            const about =
              txn.description ??
              (contractId && contractId !== other.id && markets[contractId]
                ? `On ${markets[contractId].question}`
                : undefined)
            return (
              <tr key={txn.id}>
                <td>
                  <SideCell side={lead} users={users} markets={markets} />
                </td>
                <td>
                  <span className="text-ink-1000 block">{txnKindLabel(txn.category)}</span>
                  {about && (
                    <span className="text-ink-600 block max-w-60 truncate" title={about}>
                      {about}
                    </span>
                  )}
                </td>
                <td className="text-ink-1000 text-right font-semibold">
                  {formatMoneyChange(sign * txn.amount)}
                </td>
                <td>
                  <span className="flex items-center gap-1">
                    <span className="text-ink-600">{sign > 0 ? 'from' : 'to'}</span>
                    <SideCell side={other} users={users} markets={markets} />
                  </span>
                </td>
                <td>
                  <DateTime time={txn.createdTime} />
                </td>
                <td>
                  <CopyId id={txn.id} label="transaction ID" />
                </td>
              </tr>
            )
          })}
        </tbody>
      </Table>
    </div>
  )
}

function SideCell(props: {
  side: Side
  users: Record<string, DisplayUser>
  markets: Record<string, TxnMarket>
}) {
  const { side, users, markets } = props
  if (side.type === 'BANK') return <span>Bank</span>
  if (side.type === 'CONTRACT') {
    const market = markets[side.id]
    return market ? (
      <Link
        href={contractPath(market)}
        prefetch={false}
        className="text-primary-700 block max-w-60 truncate hover:underline"
        title={market.question}
      >
        {market.question}
      </Link>
    ) : (
      <span className="text-ink-600">A deleted market</span>
    )
  }
  const user = users[side.id]
  return (
    <Link
      href={`/admin/members/${side.id}`}
      prefetch={false}
      className="text-ink-1000 inline-flex items-center gap-2 hover:underline"
    >
      <span aria-hidden="true">
        <Avatar
          username={user?.username}
          name={user?.name}
          userId={side.id}
          avatarUrl={user?.avatarUrl}
          size="xs"
          noLink
        />
      </span>
      {user?.username ?? side.id}
    </Link>
  )
}
