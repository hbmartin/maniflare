import type { AnalyticsReport } from 'common/api/admin-types'
import { Table } from 'web/components/widgets/table'
import { readableEventName } from './event-label'
import { formatCount } from './format'

type Event = Extract<AnalyticsReport, { available: true }>['events'][number]

/** The events track() recorded most in the period, and how many members sent each. */
export function EventsTable(props: { events: Event[] }) {
  const { events } = props
  if (!events.length)
    return <p className="text-ink-600 text-sm">No events recorded in this period yet.</p>
  return (
    <div className="overflow-x-auto">
      <Table>
        <thead>
          <tr>
            <th>Event</th>
            <th className="text-right">Count</th>
            <th className="text-right">Members</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => {
            const label = readableEventName(event.name)
            return (
              <tr key={event.name}>
                <td className="max-w-xs">
                  <span className="text-ink-1000 block truncate">{label}</span>
                  {/* The name as recorded, for a query against Analytics Engine. */}
                  {label !== event.name && (
                    <span className="text-ink-600 block truncate text-xs">{event.name}</span>
                  )}
                </td>
                <td className="text-right">{formatCount(event.count)}</td>
                <td className="text-right">{formatCount(event.members)}</td>
              </tr>
            )
          })}
        </tbody>
      </Table>
    </div>
  )
}
