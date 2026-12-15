import { API_ROUTES } from 'common/api/routes'
import type { APIParams, APIPath, APIResponse } from 'common/api/schema'
import { APIError, ErrorCode, getApiUrl } from 'common/api/utils'
import { forEach } from 'lodash'
import { removeUndefinedProps } from 'common/util/object'

// The browser's API client. Calls go to /api on the page's own origin, and
// the browser sends the session cookie with them, so no call carries a
// token. A page rendered on the server calls the API through serverApi
// (web/lib/api/server-api.ts) instead.

/**
 * Calls an API endpoint: the browser's `api()`, or the server's
 * `serverApi(ctx)` while rendering a page. Code shared by both takes one.
 */
export type ApiCaller = <P extends APIPath>(
  path: P,
  params: APIParams<P>
) => Promise<APIResponse<P>>

/** Calls an endpoint from the browser, as the signed-in User. */
export function unauthedApi<P extends APIPath>(path: P, params: APIParams<P>) {
  const { url, rest } = formatApiCall(path, params)
  return baseApiCall(url, API_ROUTES[path].method, rest) as Promise<APIResponse<P>>
}

// The URL of a call, with the params that are part of its path (like
// market/:id) put in, and the params that are left to send. The caller's
// params are left as they are: a caller that sends the same object again
// (a refresh) gets the same URL. A param fills only a whole segment named
// for it, encoded, so a value can't reach another path (`../admin`).
export const formatApiCall = (path: APIPath, params: APIParams<APIPath>) => {
  const rest: Record<string, unknown> = { ...params }
  const url = getApiUrl(path)
    .split('/')
    .map((segment) => {
      const key = segment.startsWith(':') ? segment.slice(1) : undefined
      if (key === undefined || !(key in rest)) return segment
      const value = rest[key]
      delete rest[key]
      return encodeURIComponent(String(value))
    })
    .join('/')
  return { url, rest }
}

export const formatApiUrlWithParams = (path: APIPath, params: APIParams<APIPath>) =>
  formatApiCall(path, params).url

export function appendQuery(url: string, props: Record<string, any>) {
  const [base, query] = url.split(/\?(.+)/)
  const params = new URLSearchParams(query)
  forEach(removeUndefinedProps(props ?? {}), (v, k) => {
    if (Array.isArray(v)) {
      v.forEach((item) => params.append(k + '[]', item))
    } else {
      params.set(k, v)
    }
  })
  return `${base}?${params.toString()}`
}

export type BaseApiCallOptions = {
  // Browser fetch cache mode. Pass 'no-store' on a refetch that follows a
  // mutation: cached GET endpoints (max-age + stale-while-revalidate) can
  // otherwise legally serve the pre-mutation state for several seconds.
  cache?: RequestCache
  // Lets typeahead and other superseding reads stop obsolete client work.
  signal?: AbortSignal
}

export async function baseApiCall(
  url: string,
  method: 'POST' | 'GET',
  params: any,
  options?: BaseApiCallOptions
) {
  const actualUrl = method === 'POST' ? url : appendQuery(url, params)
  // The URL is relative: fetch resolves it against the page.
  return fetch(actualUrl, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    method: method,
    cache: options?.cache,
    signal: options?.signal,
    body: params == null || method === 'GET' ? undefined : JSON.stringify(params),
  }).then(async (resp) => {
    // An error page from in front of the API (a 502) isn't JSON.
    const text = await resp.text()
    let json: { [k: string]: any } | undefined
    try {
      json = text ? JSON.parse(text) : undefined
    } catch {
      json = undefined
    }
    if (!resp.ok) {
      throw new APIError(
        resp.status as ErrorCode,
        json?.message ?? (resp.statusText || 'The request failed'),
        json?.details
      )
    }
    if (json === undefined) throw new APIError(500, 'The server sent a response that is not JSON')
    return json
  })
}
