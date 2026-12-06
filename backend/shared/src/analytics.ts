import { trackAuditEvent } from 'shared/audit-events'
import { tryOrLogError } from 'shared/helpers/try-or-log-error'
import { log } from 'shared/monitoring/log'
import { tryGetContext } from 'shared/runtime/context'

// Events go to Workers Analytics Engine, the ANALYTICS binding's dataset,
// one data point each. The index is the event's name, and the blobs are
// [name, user id, market id, other properties as JSON]. Query them with the
// Analytics Engine SQL API, e.g.
//   SELECT blob1 AS event, SUM(_sample_interval) AS n FROM maniflare_events
//   WHERE timestamp > NOW() - INTERVAL '1' DAY GROUP BY event

// A data point's blobs total at most 16 KB.
const MAX_PROPERTIES_CHARS = 3000

export function recordEvent(
  name: string,
  userId?: string | null,
  contractId?: string | null,
  properties?: Record<string, unknown>
) {
  const dataset = tryGetContext()?.env.ANALYTICS
  if (!dataset) return
  try {
    dataset.writeDataPoint({
      indexes: [name.slice(0, 64)],
      blobs: [
        name.slice(0, 100),
        userId ?? '',
        contractId ?? '',
        JSON.stringify(properties ?? {}).slice(0, MAX_PROPERTIES_CHARS),
      ],
    })
  } catch (err) {
    log.warn('event not recorded', { name, err })
  }
}

export const track = async (
  userId: string,
  eventName: string,
  eventProperties?: Record<string, unknown>,
  _amplitudeProperties?: unknown
) => {
  const { contractId, ...properties } = eventProperties ?? {}
  recordEvent(
    eventName,
    userId,
    typeof contractId === 'string' ? contractId : undefined,
    properties
  )
}

/** An event that is also kept in the audit log. */
export const trackPublicEvent = async (
  userId: string,
  eventName: string,
  eventProperties?: any,
  _amplitudeProperties?: unknown
) => {
  const { contractId, commentId, ...data } = eventProperties ?? {}
  recordEvent(eventName, userId, contractId, data)
  return await tryOrLogError(
    trackAuditEvent(userId, eventName, contractId, commentId, data)
  )
}
