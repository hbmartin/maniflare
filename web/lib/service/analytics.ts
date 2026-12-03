import { ENV } from 'common/envs/constants'
import { db } from 'web/lib/supabase/db'
import { removeUndefinedProps } from 'common/util/object'
import { ShareEvent } from 'common/events'
import { api, completeQuest } from 'web/lib/api/api'
import { auth } from 'web/lib/firebase/users'
import { QuestType } from 'common/quest'
import { run, SupabaseClient } from 'common/supabase/utils'
import { Json } from 'common/supabase/schema'

type EventIds = {
  contractId?: string | null
  commentId?: string | null
  adId?: string | null
}

type EventData = Record<string, Json | undefined>

// Resolves true once the event is stored and false if storing it failed.
// Nothing here retries; a caller that must not lose an event can.
export async function track(name: string, properties?: EventIds & EventData) {
  const userId = auth.currentUser?.uid

  const { contractId, adId, commentId, ...data } = properties ?? {}
  try {
    if (ENV !== 'PROD') {
      console.log(name, userId, properties)
    }
    await insertUserEvent(name, data, db, userId, contractId, commentId, adId)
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

function insertUserEvent(
  name: string,
  data: EventData,
  db: SupabaseClient,
  userId?: string | null,
  contractId?: string | null,
  commentId?: string | null,
  adId?: string | null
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
  return run(
    db.from('user_events').insert({
      name,
      data: removeUndefinedProps(data) as Record<string, Json>,
      user_id: userId,
      contract_id: contractId,
      comment_id: commentId,
      ad_id: adId,
    })
  )
}
