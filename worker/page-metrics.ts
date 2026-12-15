import { PAGE_ROUTE_HEADER } from 'common/util/route-pattern'
import { elapsedSince, recordMetric } from 'shared/metrics'

// A page render's metric (shared/metrics.ts): its route, its status and how
// long the Worker waited for the web app's response to begin.

const DATA_PATH = /^\/_next\/data\/[^/]+(\/.*)\.json$/

/**
 * Records the render of `request`, begun at `start`, and returns `response`
 * without the route header the page set for it.
 */
export function recordPageRender(
  request: Request,
  response: Response,
  start: number,
  cold: boolean
) {
  const { pathname } = new URL(request.url)
  const data = DATA_PATH.exec(pathname)
  const route = response.headers.get(PAGE_ROUTE_HEADER)
  recordMetric({
    kind: 'page',
    name: route || unnamedPage(response.status, data ? pageOfData(data[1]) : pathname),
    outcome: String(response.status),
    status: response.status,
    source: data ? 'data' : 'document',
    durationMs: elapsedSince(start),
    cold,
  })
  return route === null ? response : withoutRouteHeader(response)
}

/** A page request sent to sign in first, without rendering. */
export function recordSignInRedirect(response: Response) {
  recordMetric({
    kind: 'page',
    name: '(sign-in redirect)',
    outcome: String(response.status),
    status: response.status,
    source: 'document',
  })
}

// /_next/data/<build>/index.json is the data of /.
const pageOfData = (path: string) => (path === '/index' ? '/' : path)

// Every page with a parameter in its route names itself (withServerApi in
// web). One that doesn't has a fixed path, which names it when it rendered.
// Anything else, such as a 404 for a mistyped link or a slash-trimming
// redirect, could have a token or a scanner's guess in its path.
function unnamedPage(status: number, path: string) {
  if (status >= 200 && status < 300) return path
  return status === 404 ? '(no route)' : status < 400 ? '(redirect)' : '(error)'
}

function withoutRouteHeader(response: Response) {
  try {
    response.headers.delete(PAGE_ROUTE_HEADER)
    return response
  } catch {
    // Headers that can't change: remove it from a copy.
    const copy = new Response(response.body, response)
    copy.headers.delete(PAGE_ROUTE_HEADER)
    return copy
  }
}
