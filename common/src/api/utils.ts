import { API_ROUTES } from './routes'
import type { APIPath } from './schema'

export type ErrorCode =
  | 400 // your input is bad (like zod is mad)
  | 401 // you aren't logged in / your account doesn't exist
  | 403 // you aren't allowed to do it
  | 404 // we can't find it
  | 410 // the resource has been retired
  | 411 // send it with a Content-Length
  | 413 // it's too big
  | 409 // it conflicts with current state (e.g. another action in progress)
  | 429 // you're too much for us
  | 500 // we fucked up
  | 503 // we're too busy to handle your request

export class APIError extends Error {
  code: ErrorCode
  details?: unknown
  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message)
    this.code = code
    this.name = 'APIError'
    this.details = details
  }
}

/** The API's answer to a signed-in invitee who has no username yet. */
export const isOnboardingError = (e: unknown): boolean =>
  e instanceof APIError &&
  e.code === 403 &&
  !!(e.details as { onboarding?: boolean } | undefined)?.onboarding

/** The API's answer to a session whose User has been deactivated. */
export const isDeactivatedError = (e: unknown): boolean =>
  e instanceof APIError &&
  e.code === 403 &&
  !!(e.details as { deactivated?: boolean } | undefined)?.deactivated

/**
 * A busy server's answer to a costly computation it can't start now. A retry
 * a moment later should get through, unlike other 503s (such as an isolate
 * that ran out of memory).
 */
export const isBusyError = (e: unknown): boolean =>
  e instanceof APIError && e.code === 503 && !!(e.details as { busy?: boolean } | undefined)?.busy

/**
 * A session the API no longer accepts: ended or revoked (401), or its User
 * deactivated. Either way the visitor signs in again.
 */
export const isEndedSessionError = (e: unknown): boolean =>
  (e instanceof APIError && e.code === 401) || isDeactivatedError(e)

export function pathWithPrefix(path: APIPath) {
  return API_ROUTES[path].public ? `v0/${path}` : path
}

/**
 * The realtime websocket, on the page's own origin. NEXT_PUBLIC_WS_URL
 * points elsewhere where the page and the API are served apart, as under
 * `next dev`.
 */
export function getWebsocketUrl() {
  if (process.env.NEXT_PUBLIC_WS_URL) return process.env.NEXT_PUBLIC_WS_URL
  // Only called in the browser; common is also built without the DOM types.
  const { protocol, host } = (
    globalThis as unknown as { location: { protocol: string; host: string } }
  ).location
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}/ws`
}

/** An endpoint's path on the page's own origin, as `/api/v0/bets`. */
export function getApiUrl(path: string) {
  if (Object.hasOwn(API_ROUTES, path)) {
    path = pathWithPrefix(path as APIPath)
  }
  return `/api/${path}`
}
