import { groupBy, partition, sortBy, uniq } from 'lodash'

import {
  EMAIL_DELIVERY_OUTCOMES,
  EMAIL_QUEUE_OUTCOMES,
  type AnalyticsReport,
} from 'common/api/admin-types'
import { Col } from 'web/components/layout/col'
import { Table } from 'web/components/widgets/table'
import { formatCount } from './format'

type EmailCount = Extract<AnalyticsReport, { available: true }>['emails'][number]

const DELIVERY: readonly string[] = EMAIL_DELIVERY_OUTCOMES

/**
 * Each email template's deliveries in the period, by how they went, and what
 * the email queue did besides: a retried email is delivered again later, so
 * the two are counted apart.
 */
export function EmailsTable(props: { emails: EmailCount[] }) {
  const { emails } = props
  if (!emails.length)
    return <p className="text-ink-500 text-sm">No email deliveries recorded in this period yet.</p>
  const [deliveries, queue] = partition(emails, (e) => DELIVERY.includes(e.outcome))
  return (
    <Col className="gap-4">
      {deliveries.length > 0 && (
        <OutcomeTable label="Delivered" counts={deliveries} order={EMAIL_DELIVERY_OUTCOMES} />
      )}
      {queue.length > 0 && (
        <OutcomeTable label="In the queue" counts={queue} order={EMAIL_QUEUE_OUTCOMES} />
      )}
    </Col>
  )
}

function OutcomeTable(props: { label: string; counts: EmailCount[]; order: readonly string[] }) {
  const { label, counts, order } = props
  // The known outcomes in their order, then any others (older data) by name.
  const outcomes = sortBy(uniq(counts.map((e) => e.outcome)), [
    (o) => (order.includes(o) ? order.indexOf(o) : order.length),
    (o) => o,
  ])
  const byName = groupBy(counts, (e) => e.name)
  return (
    <div className="overflow-x-auto">
      <Table>
        <thead>
          <tr>
            <th>{label}</th>
            {outcomes.map((outcome) => (
              <th key={outcome} className="text-right">
                {outcome}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Object.entries(byName).map(([name, rows]) => (
            <tr key={name}>
              <td className="font-mono text-xs">{name}</td>
              {outcomes.map((outcome) => (
                <td key={outcome} className="text-right">
                  {formatCount(rows.find((c) => c.outcome === outcome)?.count ?? 0)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  )
}
