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
      { env, waitUntil, outbox: createOutbox(env, waitUntil) },
      async () => {
        const { pathname } = new URL(request.url)
        if (isApiPath(pathname))
          return (await loadApi()).fetch(request, env, ctx)
        if (!loadWeb)
          return new Response('This Worker serves only /api and /ws.', {
            status: 404,
          })
        return (await loadWeb()).fetch(request, env, ctx)
      }
    )
  }
}
