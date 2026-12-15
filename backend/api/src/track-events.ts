import { MANALINK_COPY_EVENT } from 'common/events'
import { recordEvent } from 'shared/analytics'
import type { APIHandler } from './helpers/endpoint'

// The browser's track() calls, sent in batches.
export const trackEvents: APIHandler<'track-events'> = async ({ events }, auth) => {
  for (const { name, contractId, properties } of events) {
    if (name === MANALINK_COPY_EVENT) {
      // Older clients may still include the redeemable URL.
      recordEvent(name, auth.uid, undefined, { type: 'copy sharing link' })
    } else {
      recordEvent(name, auth.uid, contractId, properties)
    }
  }
  return { success: true }
}
