import { groupBy, sortBy, uniq } from 'lodash'

import type { AnalyticsReport } from 'common/api/admin-types'
import { Table } from 'web/components/widgets/table'
import { formatCount } from './format'

type EmailCount = Extract<AnalyticsReport, { available: true }>['emails'][number]

// The usual outcomes first, then any others in name order.
const OUTCOME_ORDER = ['sent', 'logged', 'retried', 'dead-lettered', 'refused', 'unknown']

/** Each email template's deliveries in the period, by how they went. */
export function EmailsTable(props: { emails: EmailCount[] }) {
  const { emails } = props
  if (!emails.length)
    return <p className="text-ink-500 text-sm">No email deliveries recorded in this period yet.</p>
  const outcomes = sortBy(uniq(emails.map((e) => e.outcome)), (o) => {
    const i = OUTCOME_ORDER.indexOf(o)
    return i < 0 ? OUTCOME_ORDER.length : i
  })
  const byName = groupBy(emails, (e) => e.name)
  return (
    <div className="overflow-x-auto">
      <Table>
        <thead>
          <tr>
            <th>Email</th>
            {outcomes.map((outcome) => (
              <th key={outcome} className="text-right">
                {outcome}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Object.entries(byName).map(([name, counts]) => (
            <tr key={name}>
              <td className="font-mono text-xs">{name}</td>
              {outcomes.map((outcome) => (
                <td key={outcome} className="text-right">
                  {formatCount(counts.find((c) => c.outcome === outcome)?.count ?? 0)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  )
}
