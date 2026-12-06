// The Worker serves the web app and the API together. It registers its API
// here, so a page rendered on the server calls the API in-process, as the
// User whose request it is. OpenNext bundles the web app with its own copy
// of this module, so the function lives on globalThis.

export type ApiFetch = (request: Request) => Promise<Response>

const KEY = Symbol.for('maniflare.in-process-api')

/** Set once by the Worker. */
export const setInProcessApi = (fetch: ApiFetch) => {
  ;(globalThis as Record<symbol, unknown>)[KEY] = fetch
}

/** The API in this process, or undefined (as under `next dev`). */
export const inProcessApi = () =>
  (globalThis as Record<symbol, unknown>)[KEY] as ApiFetch | undefined
