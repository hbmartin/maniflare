import type { AnalyticsReport } from 'common/api/admin-types'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { formatCount } from './format'

type Realtime = Extract<AnalyticsReport, { available: true }>['realtime']

/**
 * Live updates over the period: sockets, subscriptions and broadcasts. A
 * broadcast and the open-socket count are no one member's, so one member's
 * view leaves them out.
 */
export function RealtimeFigures(props: { realtime: Realtime; member: boolean }) {
  const { realtime, member } = props
  return (
    <Row className="flex-wrap gap-x-8 gap-y-4">
      {!member && <Figure label="Peak open sockets" value={realtime.peakSockets} />}
      <Figure label="Connections" value={realtime.connects} />
      <Figure label="Refused" value={realtime.refused} />
      <Figure label="Closed" value={realtime.closes} />
      <Figure label="Subscribes" value={realtime.subscribes} />
      {!member && <Figure label="Broadcasts" value={realtime.broadcasts} />}
      {!member && <Figure label="Messages sent" value={realtime.framesSent} />}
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
