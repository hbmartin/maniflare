import { ENV } from 'common/envs/constants'
import { ShareEvent } from 'common/events'
import { api, completeQuest } from 'web/lib/api/api'
import { getSignedInUserId } from 'web/lib/auth/signed-in-user'
import { QuestType } from 'common/quest'

type EventIds = {
  contractId?: string | null
  commentId?: string | null
  adId?: string | null
}

type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

type EventData = Record<string, Json | undefined>

// Resolves true once the event is recorded and false if recording it
// failed. Nothing here retries; a caller that must not lose an event can.
// Only market views and shares are recorded for now; other events are
// logged outside production.
export async function track(name: string, properties?: EventIds & EventData) {
  const userId = getSignedInUserId()

  const contractId = properties?.contractId
  try {
    if (ENV !== 'PROD') {
      console.log(name, userId, properties)
    }
    await recordEvent(name, userId, contractId)
    return true
  } catch (e) {
    console.log('error tracking event:', e)
    return false
  }
}

// Convenience functions:

export const trackCallback =
  (eventName: string, eventProperties?: any) => () => {
    track(eventName, eventProperties)
  }

export const withTracking =
  (
    f: (() => void) | (() => Promise<void>),
    eventName: string,
    eventProperties?: any
  ) =>
  async () => {
    const promise = f()
    track(eventName, eventProperties)
    await promise
  }

export async function trackShareEvent(
  eventName: string,
  url: string,
  eventProperties?: any
) {
  const shareEventData: Omit<ShareEvent, 'timestamp' | 'name'> = {
    url,
    type: 'copy sharing link',
  }
  await track(eventName, {
    ...shareEventData,
    ...eventProperties,
  })
  completeQuest({ questType: 'SHARES' as QuestType }).catch(() => {})
}

function recordEvent(
  name: string,
  userId?: string | null,
  contractId?: string | null
) {
  if ((name === 'view market' || name === 'view market card') && contractId) {
    const kind = name === 'view market' ? 'page' : 'card'
    if (userId == null) {
      return api('record-contract-view', { contractId, kind })
    } else {
      return api('record-contract-view', { userId, contractId, kind })
    }
  } else if (name === 'copy market link' && contractId && userId != null) {
    // Counts toward the daily sharing quest.
    return api('record-contract-interaction', {
      contractId,
      kind: 'page share',
    })
  }
  return undefined
}
