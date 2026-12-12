import { setInProcessApi } from 'common/api/in-process'
import { signInPathForPage } from 'common/auth/auth-pages'
import {
  cookieHeaderHasSession,
  PUBLIC_PAGE_PATHS,
} from 'common/auth/session-cookie'
import { createOutbox } from 'shared/realtime/outbox'
import { runWithContext, tryGetContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { rememberOrigin } from './origin'

type Handler = {
  fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Response | Promise<Response>
}

const isApiPath = (pathname: string) =>
  pathname === '/api' ||
  pathname.startsWith('/api/') ||
  pathname === '/ws' ||
  pathname.startsWith('/media/')

// The API (better-auth, zod schemas, Hono) and the web app are each loaded on
// the first request that needs them, which keeps Worker startup short and
// spares page-only isolates the API's setup, and the other way round.
let api: Promise<Handler> | undefined
const loadApi = () =>
  (api ??= import('api/hono/app').then(({ createApiApp }) => createApiApp()))

// Pages rendered on the server call the API in-process, in the context of
// the page's request (server-api.ts in web).
setInProcessApi((request) => {
  const call = tryGetContext()?.api
  if (!call) throw new Error('The API is called in-process only in a request')
  return call(request)
})

/**
 * Routes /api, /ws and /media to the Hono API and everything else to the web
 * app.
 */
export function createFetchHandler(loadWeb?: () => Promise<Handler>) {
  return (request: Request, env: Env, ctx: ExecutionContext) => {
    const waitUntil = (promise: Promise<unknown>) => ctx.waitUntil(promise)
    const { origin } = new URL(request.url)
    return runWithContext(
      {
        env,
        waitUntil,
        outbox: createOutbox(env, waitUntil),
        origin,
        // A page's call comes addressed to the API process of `next dev`
        // (server-api.ts in web). It goes to the API at the page's own
        // origin, so better-auth reads the cookie the browser sent: over
        // HTTPS, the session cookie's name has the __Secure- prefix.
        api: async (apiRequest) => {
          const { pathname, search } = new URL(apiRequest.url)
          const sameOrigin = new Request(
            new URL(pathname + search, origin),
            apiRequest
          )
          return (await loadApi()).fetch(sameOrigin, env, ctx)
        },
      },
      async () => {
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
        if (signIn) return signIn
        return (await loadWeb()).fetch(request, env, ctx)
      }
    )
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
  return Response.redirect(signIn.toString(), 302)
}
