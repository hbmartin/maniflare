import { recordEvent } from 'shared/analytics'
import type { APIHandler } from './helpers/endpoint'

// The browser's track() calls, sent in batches.
export const trackEvents: APIHandler<'track-events'> = async (
  { events },
  auth
) => {
  for (const { name, contractId, properties } of events)
    recordEvent(name, auth.uid, contractId, properties)
  return { success: true }
}
