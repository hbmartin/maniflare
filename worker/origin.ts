import { cookieHeaderHasSession } from 'common/auth/session-cookie'
import { BRANDING_ASSET_PATHS } from 'common/instance-branding'
import { MARKET_BANNER_PATH } from 'common/market-banner'
import type { Env } from 'shared/runtime/env'

// Where the instance is served from, for absolute links in work that has no
// request: scheduled jobs' emails, the email queue and Workflows. The
// INSTANCE_URL var says, when set. Otherwise it's the origin a member's
// browser last used, which each isolate records in KV.

const KEY = 'instance-origin'
let recorded: string | undefined

// API paths that answer without checking the session.
const UNCHECKED = [
  '/api/health',
  '/api/unsubscribe',
  BRANDING_ASSET_PATHS.logo,
  BRANDING_ASSET_PATHS.favicon,
]
const UNCHECKED_PREFIXES = ['/api/auth/', MARKET_BANNER_PATH]

/**
 * Records the origin of an API request the API accepted from a signed-in
 * browser: a session cookie is kept per host, so it was signed in at that
 * origin. Anyone can send other requests, with any cookie, to any hostname
 * the Worker answers on (its workers.dev address, a preview URL), so they
 * say nothing. Written once per isolate, and only when it changed.
 */
export function rememberOrigin(
  env: Env,
  request: Request,
  response: Response,
  waitUntil: (promise: Promise<unknown>) => void
) {
  if (env.INSTANCE_URL || !response.ok) return
  const { origin, pathname } = new URL(request.url)
  if (recorded === origin) return
  if (
    UNCHECKED.includes(pathname) ||
    UNCHECKED_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
    !cookieHeaderHasSession(request.headers.get('cookie'))
  )
    return
  recorded = origin
  waitUntil(
    (async () => {
      if ((await env.KV.get(KEY)) !== origin) await env.KV.put(KEY, origin)
    })().catch(() => {
      recorded = undefined
    })
  )
}

/** The origin for links made without a request, if one is known. */
export const backgroundOrigin = async (env: Env) =>
  env.INSTANCE_URL || (await env.KV.get(KEY)) || undefined
