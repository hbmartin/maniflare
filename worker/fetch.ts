import {
  cookieHeaderHasSession,
  PUBLIC_PAGE_PATHS,
} from 'common/auth/session-cookie'
import { createOutbox } from 'shared/realtime/outbox'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'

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

/**
 * Routes /api, /ws and /media to the Hono API and everything else to the web
 * app.
 */
export function createFetchHandler(loadWeb?: () => Promise<Handler>) {
  return (request: Request, env: Env, ctx: ExecutionContext) => {
    const waitUntil = (promise: Promise<unknown>) => ctx.waitUntil(promise)
    return runWithContext(
      {
        env,
        waitUntil,
        outbox: createOutbox(env, waitUntil),
        origin: new URL(request.url).origin,
      },
      async () => {
        const { pathname } = new URL(request.url)
        if (isApiPath(pathname))
          return (await loadApi()).fetch(request, env, ctx)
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
 * Members only: a page request without a session cookie goes to sign-in, to
 * come back afterwards. (web/proxy.ts does the same under `next dev`; static
 * assets are served before the Worker runs.) Whether the session is valid is
 * for the API to say, when the page asks it for data.
 */
export function signInRedirect(request: Request) {
  const url = new URL(request.url)
  if (PUBLIC_PAGE_PATHS.includes(url.pathname)) return undefined
  if (cookieHeaderHasSession(request.headers.get('cookie'))) return undefined
  const signIn = new URL('/sign-in', url)
  const back = url.pathname + url.search
  if (back !== '/') signIn.searchParams.set('next', back)
  return Response.redirect(signIn.toString(), 302)
}
