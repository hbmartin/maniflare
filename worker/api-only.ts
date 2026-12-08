import type { QueuedEmail } from 'shared/email/send'
import type { Env } from 'shared/runtime/env'
import { queue, scheduled } from './background'
import { createFetchHandler } from './fetch'

// The Worker without the web app, for local API work (`pnpm dev:api`) and the
// Worker tests. It needs no OpenNext build, and is never deployed.

export { Realtime, WriteCoordinator } from './durable-objects'
export { JobWorkflow } from './background'

const handle = createFetchHandler()

export default {
  fetch: (request, env, ctx) => handle(asForwarded(request), env, ctx),
  scheduled,
  queue,
} satisfies ExportedHandler<Env, QueuedEmail>

/**
 * Under `pnpm dev`, next dev forwards /api and /media here with the page's
 * host in x-forwarded-host (and its protocol in x-forwarded-proto). Serving
 * them as the page's origin keeps sign-in's origin check, and the links the
 * API makes, on the page's address. Only this entry trusts the headers: the
 * deployed Worker serves pages itself.
 */
function asForwarded(request: Request) {
  const host = request.headers.get('x-forwarded-host')
  if (!host) return request
  const url = new URL(request.url)
  url.host = host
  const proto = request.headers.get('x-forwarded-proto')
  if (proto === 'http' || proto === 'https') url.protocol = `${proto}:`
  return new Request(url, request)
}
