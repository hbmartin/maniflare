import { ENV } from 'common/envs/constants'
import { MANALINK_COPY_EVENT, type ShareEvent } from 'common/events'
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
// Market views and shares also count toward views and the sharing quest.
// Every signed-in event goes to Analytics Engine, in batches.
export async function track(name: string, properties?: EventIds & EventData) {
  const userId = getSignedInUserId()

  const contractId = properties?.contractId
  try {
    if (ENV !== 'PROD') {
      console.log(name, userId, properties)
    }
    if (userId) queueEvent(name, properties)
    await recordEvent(name, userId, contractId)
    return true
  } catch (e) {
    console.log('error tracking event:', e)
    return false
  }
}

type QueuedEvent = {
  name: string
  contractId?: string
  properties?: Record<string, unknown>
}

// Sent every few seconds, 50 at most at a time (the endpoint's limit), and
// when the page is hidden or closed.
const FLUSH_MS = 5000
const MAX_BATCH = 50
const queued: QueuedEvent[] = []
let flushTimer: ReturnType<typeof setTimeout> | undefined

function queueEvent(name: string, properties?: EventIds & EventData) {
  const { contractId, commentId: _c, adId: _a, ...rest } = properties ?? {}
  queued.push({
    name: name.slice(0, 100),
    contractId: contractId ?? undefined,
    properties: rest,
  })
  if (queued.length >= MAX_BATCH) flushEvents()
  else flushTimer ??= setTimeout(() => flushEvents(), FLUSH_MS)
}

function flushEvents(leaving = false) {
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = undefined
  while (queued.length) {
    const body = JSON.stringify({ events: queued.splice(0, MAX_BATCH) })
    // A beacon outlives the page; it carries the session cookie.
    if (leaving && navigator.sendBeacon?.(
      '/api/track-events',
      new Blob([body], { type: 'application/json' })
    ))
      continue
    fetch('/api/track-events', {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      keepalive: true,
    }).catch(() => {})
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => flushEvents(true))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushEvents(true)
  })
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
  if (eventName === MANALINK_COPY_EVENT) {
    // The URL itself redeems the Manalink.
    await track(eventName, { type: 'copy sharing link' })
  } else {
    const shareEventData: Omit<ShareEvent, 'timestamp' | 'name'> = {
      url,
      type: 'copy sharing link',
    }
    await track(eventName, { ...shareEventData, ...eventProperties })
  }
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
