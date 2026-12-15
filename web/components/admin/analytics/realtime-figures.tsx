import type { AnalyticsReport } from 'common/api/admin-types'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { formatCount } from './format'

type Realtime = Extract<AnalyticsReport, { available: true }>['realtime']

/** Live updates over the period: sockets, subscriptions and broadcasts. */
export function RealtimeFigures(props: { realtime: Realtime }) {
  const { realtime } = props
  return (
    <Row className="flex-wrap gap-x-8 gap-y-4">
      <Figure label="Peak open sockets" value={realtime.peakSockets} />
      <Figure label="Connections" value={realtime.connects} />
      <Figure label="Refused" value={realtime.refused} />
      <Figure label="Closed" value={realtime.closes} />
      <Figure label="Subscribes" value={realtime.subscribes} />
      <Figure label="Broadcasts" value={realtime.broadcasts} />
      <Figure label="Messages sent" value={realtime.framesSent} />
    </Row>
  )
}

function Figure(props: { label: string; value: number }) {
  return (
    <Col>
      <span className="text-ink-500 text-sm">{props.label}</span>
      <span className="text-xl font-semibold">{formatCount(props.value)}</span>
    </Col>
  )
}
