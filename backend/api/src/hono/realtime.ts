import type { Context } from 'hono'

import { APIError } from 'common/api/utils'
import { recordMetric } from 'shared/metrics'
import {
  REALTIME_AUTH_GENERATION_HEADER,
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
  const { uid, authGeneration } = await admit(c)
  const headers = new Headers(c.req.raw.headers)
  headers.set(REALTIME_UID_HEADER, uid)
  headers.set(REALTIME_AUTH_GENERATION_HEADER, String(authGeneration))
  return realtimeStub(c.env).fetch(new Request(c.req.raw, { headers }))
}

/** The member the socket is for; a refusal counts as a refused connection. */
async function admit(c: Context<AppEnv>) {
  try {
    // A browser sends the session cookie on a websocket opened from any site.
    if (!fromThisSite(c.req.raw)) throw new APIError(403, 'Websockets from other sites are refused')
    return await requireMember(c)
  } catch (error) {
    // The Realtime object counts its own refusals, as of a deactivated User.
    if (error instanceof APIError)
      recordMetric({ kind: 'realtime', name: 'connect', outcome: 'refused', userId: c.get('uid') })
    throw error
  }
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
