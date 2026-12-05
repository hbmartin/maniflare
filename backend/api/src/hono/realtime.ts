import type { Context } from 'hono'

import { APIError } from 'common/api/utils'
import {
  REALTIME_AUTHORIZED_AT_HEADER,
  REALTIME_UID_HEADER,
  realtimeStub,
} from 'shared/realtime/client'
import { requireMember, type AppEnv } from './auth'

/**
 * GET /ws: a websocket for realtime updates, for a signed-in User (session
 * cookie or API key) only. The Realtime object holds it; the User it is for
 * comes from here, never from the client.
 */
export async function connectRealtime(c: Context<AppEnv>) {
  if (c.req.header('upgrade')?.toLowerCase() !== 'websocket')
    return c.json({ message: 'Expected a websocket upgrade' }, 426)
  // A browser sends the session cookie on a websocket opened from any site.
  if (!fromThisSite(c.req.raw))
    throw new APIError(403, 'Websockets from other sites are refused')
  const startedAt = Date.now()
  const { uid } = await requireMember(c)
  const headers = new Headers(c.req.raw.headers)
  headers.set(REALTIME_UID_HEADER, uid)
  headers.set(REALTIME_AUTHORIZED_AT_HEADER, String(startedAt))
  return realtimeStub(c.env).fetch(new Request(c.req.raw, { headers }))
}

// The page's host, or no Origin at all, as from a script with an API key.
// Ports aside: in local development the page and the API differ only in port.
function fromThisSite(request: Request) {
  const origin = request.headers.get('origin')
  if (!origin) return true
  try {
    return new URL(origin).hostname === new URL(request.url).hostname
  } catch {
    return false
  }
}
