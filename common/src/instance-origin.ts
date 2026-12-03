// The instance's origin (as https://markets.example.com), for links that
// have to be absolute: in API responses, emails and copied share links.
// In the browser it's the page's origin. On the server the backend says
// what it is: the origin of the request being served, or the INSTANCE_URL
// var where there is no request, as in scheduled jobs.

let serverOrigin: () => string | undefined = () => undefined

/** Set once by the backend, to read the origin of the request it serves. */
export const setServerOrigin = (fn: () => string | undefined) => {
  serverOrigin = fn
}

export function instanceOrigin(): string {
  const location = (globalThis as { location?: { origin?: string } }).location
  return (
    location?.origin ??
    serverOrigin() ??
    process.env.INSTANCE_URL ??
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
