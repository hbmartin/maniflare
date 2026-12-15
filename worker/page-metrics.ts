import { elapsedSince, recordMetric } from 'shared/metrics'

// A page render's metric (shared/metrics.ts): its route, its status and how
// long the Worker waited for the web app's response to begin.

const DATA_PATH = /^\/_next\/data\/[^/]+(\/.*)\.json$/

type Route = { page: string; regex: string }
/** Page patterns copied into the OpenNext build artifact. */
export type RoutesManifest = { staticRoutes: Route[]; dynamicRoutes: Route[] }

/** Records the render of `request`, begun at `start`, by its page's route. */
export function recordPageRender(
  request: Request,
  response: Response,
  start: number,
  cold: boolean,
  routes: RoutesManifest
) {
  const { pathname } = new URL(request.url)
  const data = DATA_PATH.exec(pathname)
  const path = data ? pageOfData(data[1]) : pathname
  recordMetric({
    kind: 'page',
    name: pageRoute(routes, path) ?? unnamedPage(response.status, path),
    outcome: String(response.status),
    status: response.status,
    source: data ? 'data' : 'document',
    durationMs: elapsedSince(start),
    cold,
  })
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

const compiled = new WeakMap<RoutesManifest, { page: string; regex: RegExp }[]>()

/**
 * The route that serves `path`, as Next.js picks it: a page with a fixed
 * path first, then the dynamic routes in the manifest's order, the most
 * specific first. /topic/topic is /topic/[topicSlug], whatever its words.
 */
function pageRoute(manifest: RoutesManifest, path: string) {
  let routes = compiled.get(manifest)
  if (!routes) {
    routes = [...manifest.staticRoutes, ...manifest.dynamicRoutes].map(({ page, regex }) => ({
      page,
      regex: new RegExp(regex),
    }))
    compiled.set(manifest, routes)
  }
  return routes.find((route) => route.regex.test(path))?.page
}

// A path no route serves names nothing, unless it rendered: then it is a
// file with a fixed path. Anything else could have a scanner's guess in it.
function unnamedPage(status: number, path: string) {
  if (status >= 200 && status < 300) return path
  return status === 404 ? '(no route)' : status < 400 ? '(redirect)' : '(error)'
}
