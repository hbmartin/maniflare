import clsx from 'clsx'

import type { AnalyticsReport } from 'common/api/admin-types'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { Table } from 'web/components/widgets/table'
import { Tooltip } from 'web/components/widgets/tooltip'
import { useMemberTimezone } from 'web/lib/member-timezone'
import { formatBucket, formatCount } from './format'

type Bucket = Extract<AnalyticsReport, { available: true }>['activity'][number]
type Measure = 'requests' | 'events' | 'members'

const MEASURES: { key: Measure; label: string }[] = [
  { key: 'requests', label: 'Member requests' },
  { key: 'events', label: 'Events' },
  { key: 'members', label: 'Active members' },
]

/**
 * Activity over the period as small multiples: one column chart per measure,
 * each on its own scale, over the same buckets. The table under them holds
 * every value.
 */
export function ActivityChart(props: { activity: Bucket[]; hourly: boolean }) {
  const { activity, hourly } = props
  if (!activity.length)
    return <p className="text-ink-500 text-sm">Nothing recorded in this period yet.</p>
  return (
    <Col className="gap-4">
      <div className="grid gap-6 md:grid-cols-3">
        {MEASURES.map(({ key, label }) => (
          <ColumnChart key={key} label={label} buckets={activity} measure={key} hourly={hourly} />
        ))}
      </div>
      <details>
        <summary className="text-ink-500 cursor-pointer text-sm">Show as a table</summary>
        <ActivityTable activity={activity} hourly={hourly} />
      </details>
    </Col>
  )
}

function ColumnChart(props: {
  label: string
  buckets: Bucket[]
  measure: Measure
  hourly: boolean
}) {
  const { label, buckets, measure, hourly } = props
  const timeZone = useMemberTimezone()
  const peak = Math.max(...buckets.map((b) => b[measure]))
  const first = buckets[0]
  const last = buckets[buckets.length - 1]
  return (
    <Col className="min-w-0 gap-1">
      <Row className="items-baseline justify-between">
        <span className="text-ink-700 text-sm font-medium">{label}</span>
        <span className="text-ink-500 text-xs">peak {formatCount(peak)}</span>
      </Row>
      <div
        className="border-ink-200 flex h-28 items-end gap-[2px] border-b"
        role="img"
        aria-label={`${label}: peak ${formatCount(peak)}`}
      >
        {buckets.map((bucket) => (
          <Tooltip
            key={bucket.time}
            text={`${formatBucket(bucket.time, hourly, timeZone, true)}: ${formatCount(bucket[measure])}`}
            className="flex h-full min-w-0 flex-1 items-end justify-center"
            noTap
          >
            <div
              className={clsx(
                'bg-primary-500 w-full max-w-6 rounded-t-[4px]',
                bucket[measure] === 0 ? 'bg-transparent' : 'min-h-0.5'
              )}
              style={{ height: peak > 0 ? `${(bucket[measure] / peak) * 100}%` : 0 }}
            />
          </Tooltip>
        ))}
      </div>
      <Row className="text-ink-500 justify-between text-xs">
        <span>{formatBucket(first.time, hourly, timeZone)}</span>
        {buckets.length > 1 && <span>{formatBucket(last.time, hourly, timeZone)}</span>}
      </Row>
    </Col>
  )
}

function ActivityTable(props: { activity: Bucket[]; hourly: boolean }) {
  const { activity, hourly } = props
  const timeZone = useMemberTimezone()
  return (
    <Table className="mt-2">
      <thead>
        <tr>
          <th>{hourly ? 'Hour' : 'Day'}</th>
          {MEASURES.map(({ key, label }) => (
            <th key={key} className="text-right">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {activity.map((bucket) => (
          <tr key={bucket.time}>
            <td>{formatBucket(bucket.time, hourly, timeZone, true)}</td>
            {MEASURES.map(({ key }) => (
              <td key={key} className="text-right">
                {formatCount(bucket[key])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </Table>
  )
}
