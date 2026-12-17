import type { InstanceStats, PeriodCounts } from 'common/api/admin-types'
import { formatMoney, formatWithCommas } from 'common/util/format'
import { adminOnly } from 'web/components/admin/admin-only'
import { AdminPage } from 'web/components/admin/admin-page'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'

// Activity on the instance, counted from the database. Events recorded by
// track() are in Workers Analytics Engine, for its SQL API.

export const getServerSideProps = adminOnly<{ stats: InstanceStats }>(async (_ctx, api) => ({
  props: { stats: await api('admin-stats', {}) },
}))

export default function StatsPage(props: { stats: InstanceStats }) {
  const { stats: data } = props
  return (
    <AdminPage
      title="Activity statistics"
      description="Members, invitations, mana and activity by period."
      url="/admin/stats"
      trackPageView="admin stats page"
    >
      <Row className="flex-wrap gap-8">
        <Figure label="Members" value={formatWithCommas(data.users)} />
        <Figure label="Pending invitations" value={formatWithCommas(data.pendingInvitations)} />
        <Figure label="Mana in balances" value={formatMoney(data.totalBalance)} />
      </Row>
      <table className="w-full text-left text-sm tabular-nums">
        <thead className="text-ink-600">
          <tr>
            <th className="py-2 font-normal" />
            <th className="py-2 text-right font-normal">Last day</th>
            <th className="py-2 text-right font-normal">Last week</th>
            <th className="py-2 text-right font-normal">Last month</th>
          </tr>
        </thead>
        <tbody className="divide-ink-200 divide-y">
          <PeriodRow label="Active members" counts={data.activeUsers} />
          <PeriodRow label="New members" counts={data.newUsers} />
          <PeriodRow label="Markets created" counts={data.marketsCreated} />
          <PeriodRow label="Bets" counts={data.bets} />
          <PeriodRow label="Comments" counts={data.comments} />
          <PeriodRow label="Volume" counts={data.volume} format={formatMoney} />
        </tbody>
      </table>
    </AdminPage>
  )
}

function Figure(props: { label: string; value: string }) {
  return (
    <Col>
      <span className="text-ink-600 text-sm">{props.label}</span>
      <span className="text-2xl font-semibold tabular-nums">{props.value}</span>
    </Col>
  )
}

function PeriodRow(props: { label: string; counts: PeriodCounts; format?: (n: number) => string }) {
  const { label, counts, format = formatWithCommas } = props
  return (
    <tr>
      <td className="py-2">{label}</td>
      <td className="py-2 text-right">{format(counts.day)}</td>
      <td className="py-2 text-right">{format(counts.week)}</td>
      <td className="py-2 text-right">{format(counts.month)}</td>
    </tr>
  )
}
