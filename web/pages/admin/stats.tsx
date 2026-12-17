import type { PeriodCounts } from 'common/api/admin-types'
import { formatMoney, formatWithCommas } from 'common/util/format'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { Row } from 'web/components/layout/row'
import { SEO } from 'web/components/SEO'
import { useAdmin } from 'web/hooks/use-admin'
import { useAPIGetter } from 'web/hooks/use-api-getter'

// Activity on the instance, counted from the database. Events recorded by
// track() are in Workers Analytics Engine, for its SQL API.

export default function StatsPage() {
  const isAdmin = useAdmin()
  const { data } = useAPIGetter('admin-stats', isAdmin ? {} : undefined)
  if (!isAdmin) return <></>

  return (
    <Page trackPageView={'admin stats page'}>
      <SEO
        title="Activity statistics"
        description="Members, invitations, mana and activity by period."
        url="/admin/stats"
      />
      <Col className="w-full gap-6 px-4 pb-10 lg:px-8">
        <PageHeader title="Activity statistics" className="pb-0" />
        {data && (
          <>
            <Row className="flex-wrap gap-8">
              <Figure label="Members" value={formatWithCommas(data.users)} />
              <Figure
                label="Pending invitations"
                value={formatWithCommas(data.pendingInvitations)}
              />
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
          </>
        )}
      </Col>
    </Page>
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
