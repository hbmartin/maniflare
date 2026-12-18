import { setInProcessApi } from 'common/api/in-process'
import { signInPathForPage } from 'common/auth/auth-pages'
import { cookieHeaderHasSession, PUBLIC_PAGE_PATHS } from 'common/auth/session-cookie'
import { log } from 'shared/monitoring/log'
import { createOutbox } from 'shared/realtime/outbox'
import { runWithContext, tryGetContext, type RuntimeContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { rememberOrigin } from './origin'
import { recordPageRender, recordSignInRedirect, type RoutesManifest } from './page-metrics'

type Handler = {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Response | Promise<Response>
}

const isApiPath = (pathname: string) =>
  pathname === '/api' ||
  pathname.startsWith('/api/') ||
  pathname === '/ws' ||
  pathname.startsWith('/media/')

const LINK_PREVIEW_USER_AGENT =
  /\b(?:facebookexternalhit|facebot|twitterbot|discordbot|slackbot-linkexpanding)\b/i

// The API (better-auth, zod schemas, Hono) and the web app are each loaded on
// the first request that needs them, which keeps Worker startup short and
// spares page-only isolates the API's setup, and the other way round.
let api: Promise<Handler> | undefined
const loadApi = () => (api ??= import('api/hono/app').then(({ createApiApp }) => createApiApp()))
// Whether this isolate has served a page yet, for metrics: the first one
// paid for loading the web app.
let servedPage = false

// Pages rendered on the server call the API in-process, in the context of
// the page's request (server-api.ts in web).
setInProcessApi((request) => {
  const call = tryGetContext()?.api
  if (!call) throw new Error('The API is called in-process only in a request')
  return call(request)
})

/**
 * Routes /api, /ws and /media to the Hono API and everything else to the web
 * app, which comes with its routes.
 */
export function createFetchHandler(
  loadWeb?: () => Promise<{ app: Handler; routes: RoutesManifest }>
) {
  return (request: Request, env: Env, ctx: ExecutionContext) => {
    const waitUntil = (promise: Promise<unknown>) => ctx.waitUntil(promise)
    const { origin } = new URL(request.url)
    const context: RuntimeContext = {
      env,
      waitUntil,
      outbox: createOutbox(env, waitUntil),
      origin,
      cf: whereFrom(request),
      // A page's call comes addressed to the API process of `next dev`
      // (server-api.ts in web). It goes to the API at the page's own
      // origin, so better-auth reads the cookie the browser sent: over
      // HTTPS, the session cookie's name has the __Secure- prefix.
      api: async (apiRequest) => {
        const { pathname, search } = new URL(apiRequest.url)
        const sameOrigin = new Request(new URL(pathname + search, origin), apiRequest)
        const handler = await loadApi()
        return runWithContext({ ...context, inProcessApi: true }, () =>
          handler.fetch(sameOrigin, env, ctx)
        )
      },
    }
    return runWithContext(context, async () => {
      const { pathname } = new URL(request.url)
      if (isApiPath(pathname)) {
        const cold = api === undefined
        let response = await (await loadApi()).fetch(request, env, ctx)
        if (cold && pathname !== '/ws') response = markApiLoad(response)
        rememberOrigin(env, request, response, waitUntil)
        return response
      }
      if (!loadWeb)
        return new Response('This Worker serves only /api and /ws.', {
          status: 404,
        })
      const signIn = signInRedirect(request)
      if (signIn) {
        // Some link preview clients send browser navigation headers. They can
        // read the public card, while browser visits go straight to sign-in.
        if (
          (request.method === 'GET' || request.method === 'HEAD') &&
          (request.headers.get('sec-fetch-mode') !== 'navigate' ||
            LINK_PREVIEW_USER_AGENT.test(request.headers.get('user-agent') ?? ''))
        ) {
          try {
            const { marketLinkPreview } = await import('api/hono/market-preview')
            const preview = await marketLinkPreview(request, env)
            if (preview) return preview
          } catch (error) {
            log.error(error)
          }
        }
        recordSignInRedirect(signIn)
        return signIn
      }
      const start = performance.now()
      const cold = !servedPage
      servedPage = true
      const { app, routes } = await loadWeb()
      let response = await app.fetch(request, env, ctx)
      if (isBareNotFound(request, response))
        response = await renderNotFound(app, request, response, env, ctx)
      recordPageRender(request, response, start, cold, routes)
      return response
    })
  }
}

/**
 * Whether the web app answered a page request with Next's bare-text 404
 * ("This page could not be found": no html, title or lang). Under OpenNext,
 * Next's own 404 rendering finds no server context, both for a URL no page
 * matches and for a page whose getServerSideProps returns `notFound`.
 */
function isBareNotFound(request: Request, response: Response) {
  if (response.status !== 404) return false
  if (request.method !== 'GET' && request.method !== 'HEAD') return false
  const { pathname } = new URL(request.url)
  if (pathname === '/404' || pathname.startsWith('/_next/')) return false
  if (!(request.headers.get('accept') ?? '').includes('text/html')) return false
  return !(response.headers.get('content-type') ?? '').includes('text/html')
}

/**
 * The app's own 404 page, served with status 404 at the URL asked for. The
 * headers stay the original response's (a route's own Referrer-Policy, say),
 * except those that describe the body.
 */
async function renderNotFound(
  app: Handler,
  request: Request,
  original: Response,
  env: Env,
  ctx: ExecutionContext
) {
  const notFound = new Request(new URL('/404', request.url), {
    method: request.method,
    headers: request.headers,
  })
  const page = await app.fetch(notFound, env, ctx)
  await original.body?.cancel()
  const headers = new Headers(original.headers)
  for (const name of ['content-type', 'content-length', 'content-encoding', 'etag']) {
    const value = page.headers.get(name)
    if (value === null) headers.delete(name)
    else headers.set(name, value)
  }
  headers.set('cache-control', 'private, no-store')
  return new Response(page.body, { status: 404, statusText: 'Not Found', headers })
}

/** Where `request` reached Cloudflare: its data center and country. */
function whereFrom(request: Request) {
  const cf = (request as { cf?: { colo?: unknown; country?: unknown } }).cf
  return {
    colo: typeof cf?.colo === 'string' ? cf.colo : undefined,
    country: typeof cf?.country === 'string' ? cf.country : undefined,
  }
}

/**
 * Marks the response to the request that loaded the API in this isolate, in
 * its Server-Timing: a slow request with this mark paid for the load. Loading
 * is CPU work, which a Worker's clock doesn't measure, so it has no duration.
 */
function markApiLoad(response: Response) {
  const mark = 'api-load;desc="first API request in this isolate"'
  try {
    response.headers.append('server-timing', mark)
    return response
  } catch {
    // Headers that can't change (a redirect's): mark a copy.
    const copy = new Response(response.body, response)
    copy.headers.append('server-timing', mark)
    return copy
  }
}

/**
 * Members only: a page request without a session cookie goes to sign-in, to
 * come back afterwards. (web/proxy.ts does the same under `next dev`; static
 * assets are served before the Worker runs.) Whether the session is valid is
 * for the API to say, when the page asks it for data.
 */
export function signInRedirect(request: Request) {
  const url = new URL(request.url)
  if (PUBLIC_PAGE_PATHS.includes(url.pathname)) return undefined
  if (cookieHeaderHasSession(request.headers.get('cookie'))) return undefined
  const signIn = new URL(signInPathForPage(url), url)
  return new Response(null, {
    status: 302,
    headers: { location: signIn.toString(), 'cache-control': 'private, no-store' },
  })
}
