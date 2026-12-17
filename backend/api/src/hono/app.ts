import { Hono, type Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { escapeRegExp } from 'lodash'

import type { APIPath } from 'common/api/schema'
import { APIError } from 'common/api/utils'
import { BRANDING_ASSET_PATHS } from 'common/instance-branding'
import { MARKET_BANNER_PATH } from 'common/market-banner'
import { apiKeyFromHeaders } from 'shared/auth/options'
import { elapsedSince, recordMetric } from 'shared/metrics'
import { log } from 'shared/monitoring/log'
import { tryGetContext } from 'shared/runtime/context'
import type { APIHandler } from '../helpers/api-handler'
import { coordinated, isCoordinated } from '../coordinator'
import { unsubscribe } from '../unsubscribe'
import { workerHandlers } from '../worker-routes'
import type { Auth } from 'shared/auth/auth'
import { getAuth, requireMember, type AppEnv } from './auth'
import { serveBrandingAsset } from './branding-assets'
import { serveMarketBanner } from './market-preview'
import { serveMedia, upload } from './media'
import { connectRealtime } from './realtime'
import { serverTiming, startTimings } from './server-timing'
import { registerEndpoint } from './typed-endpoint'

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS']

const setApiHeaders = (headers: Headers, timing: string) => {
  headers.set('x-content-type-options', 'nosniff')
  headers.set('referrer-policy', 'strict-origin-when-cross-origin')
  headers.append('server-timing', timing)
}

/** The API at /api, realtime updates at /ws, and uploaded files at /media. */
export function createApiApp() {
  const root = new Hono<AppEnv>()
  const app = new Hono<AppEnv>()
  root.onError(onError)
  app.onError(onError)

  root.notFound((c) => c.json({ message: `No API route ${c.req.method} ${c.req.path}` }, 404))

  // The first request in this isolate loaded the API, for metrics.
  let served = false
  app.use('*', async (c, next) => {
    // Defense in depth beside the SameSite=Lax session cookie: a write sent
    // from another site's page is refused. A script with an API key and the
    // pages' own server-side calls send no Origin. The unsubscribe link is
    // signed, and mail providers post to it from anywhere.
    const origin = c.req.header('origin')
    if (
      origin &&
      !SAFE_METHODS.includes(c.req.method) &&
      origin !== new URL(c.req.url).origin &&
      c.req.path !== '/api/unsubscribe'
    ) {
      recordMetric({
        kind: 'api',
        name: '(cross-origin)',
        outcome: '403',
        status: 403,
        source: 'browser',
      })
      throw new APIError(403, 'A request from another site is refused')
    }
    const start = startTimings(c)
    const cold = !served
    served = true
    await next()
    const timing = serverTiming(c.get('timings') ?? [], start)
    try {
      setApiHeaders(c.res.headers, timing)
    } catch {
      // Headers that can't change (Response.redirect's): set on a copy.
      c.res = new Response(c.res.body, c.res)
      setApiHeaders(c.res.headers, timing)
    }
    recordMetric({
      kind: 'api',
      name: c.get('endpoint') ?? routeName(c.req.path),
      outcome: String(c.res.status),
      status: c.res.status,
      userId: c.get('uid'),
      source: tryGetContext()?.inProcessApi
        ? 'page'
        : c.get('credential') === 'key'
          ? 'key'
          : 'browser',
      durationMs: elapsedSince(start),
      cold,
    })
  })

  // Says which version is serving, and which commit it was deployed from, so
  // checking that main is live takes one request.
  app.get('/health', (c) => {
    const version = c.env.CF_VERSION_METADATA
    return c.json({
      ok: true,
      version: version ? { id: version.id, tag: version.tag || null } : null,
    })
  })

  app.on(['GET', 'POST'], '/auth/*', async (c) => {
    c.set('endpoint', authRouteName(getAuth(c), c.req.path))
    // An API key stands for a session on the API's endpoints. Here it would
    // be one too (enableSessionForAPIKeys), and could make more keys or end
    // the owner's sessions: sign-in and keys are for the signed-in browser.
    if (apiKeyFromHeaders(c.req.raw.headers))
      throw new APIError(403, 'An API key cannot be used for /api/auth')
    if (c.req.path.startsWith('/api/auth/api-key/')) await requireMember(c)
    return getAuth(c).handler(c.req.raw)
  })

  app.post('/upload', upload)

  // Links in emails: signed, so they work without a session.
  app.on(['GET', 'POST'], '/unsubscribe', (c) => unsubscribe(c.req.raw))

  for (const [name, handler] of Object.entries(workerHandlers)) {
    const path = name as APIPath
    registerEndpoint(
      app,
      path,
      isCoordinated(path)
        ? coordinated(path, handler as APIHandler<APIPath>)
        : (handler as APIHandler<APIPath>)
    )
  }

  root.route('/api', app)
  root.get('/ws', connectRealtime)
  root.get(BRANDING_ASSET_PATHS.logo, (c) => serveBrandingAsset(c, 'logo'))
  root.get(BRANDING_ASSET_PATHS.favicon, (c) => serveBrandingAsset(c, 'favicon'))
  root.get(MARKET_BANNER_PATH + ':marketId/:filename', serveMarketBanner)
  root.get('/media/*', serveMedia)
  return root
}

// The routes that aren't endpoints of common/api/schema.ts. Anything else
// that matched no route is one name, whatever its path.
const OTHER_ROUTES = ['upload', 'unsubscribe', 'health']
function routeName(path: string) {
  const rest = path.replace(/^\/api\//, '')
  return OTHER_ROUTES.includes(rest) ? rest : '(no route)'
}

// Sign-in's routes are Better Auth's, named by their templates
// (auth/email-otp/send-verification-otp, auth/reset-password/:token). A path
// that is none of them is one name, whatever it says.
let authRoutes: { name: string; pattern: RegExp }[] | undefined
function authRouteName(auth: Auth, path: string) {
  authRoutes ??= Object.values(auth.api).flatMap((endpoint: unknown) => {
    const template = (endpoint as { path?: unknown } | undefined)?.path
    if (typeof template !== 'string' || !template.startsWith('/')) return []
    const pattern = template
      .split('/')
      .map((segment) => (segment.startsWith(':') ? '[^/]+' : escapeRegExp(segment)))
      .join('/')
    return [{ name: 'auth' + template, pattern: new RegExp(`^${pattern}$`) }]
  })
  const rest = path.replace(/^\/api\/auth/, '')
  return authRoutes.find((route) => route.pattern.test(rest))?.name ?? 'auth/(unknown)'
}

function onError(error: Error, c: Context<AppEnv>) {
  if (error instanceof APIError) {
    const output: { message: string; details?: unknown } = {
      message: error.message,
    }
    if (error.details != null) output.details = error.details
    return c.json(output, error.code as ContentfulStatusCode)
  }
  // The stack goes to the logs only, never to the client.
  log.error(error)
  return c.json(
    {
      message: 'An unexpected error occurred. Please try again, and report it if it persists.',
    },
    500
  )
}
