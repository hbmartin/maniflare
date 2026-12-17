// The instance's origin (as https://markets.example.com), for links that
// have to be absolute: in API responses, emails and copied share links.
// In the browser it's the page's origin. On the server the backend says
// what it is: the origin of the request being served, or the INSTANCE_URL
// var where there is no request, as in scheduled jobs. OpenNext bundles the
// web app with its own copy of this module, so the backend's reader lives on
// globalThis, where a page rendered on the server finds it too.

const KEY = Symbol.for('maniflare.server-origin')
type OriginReader = () => string | undefined
const serverOrigin = () =>
  ((globalThis as Record<symbol, unknown>)[KEY] as OriginReader | undefined)?.()

/** Set once by the backend, to read the origin of the request it serves. */
export const setServerOrigin = (fn: OriginReader) => {
  ;(globalThis as Record<symbol, unknown>)[KEY] = fn
}

export function instanceOrigin(): string {
  const location = (globalThis as { location?: { origin?: string } }).location
  return (
    location?.origin ||
    serverOrigin() ||
    process.env.INSTANCE_URL ||
    'http://localhost:8787'
  ).replace(/\/+$/, '')
}

/** An absolute link to a path on this instance. */
export const instanceUrl = (path: string) =>
  instanceOrigin() + (path.startsWith('/') ? path : `/${path}`)

/** Whether `href` is an absolute link to this instance. */
export const isInstanceUrl = (href: string) => {
  try {
    return new URL(href).origin === instanceOrigin()
  } catch {
    return false
  }
}
