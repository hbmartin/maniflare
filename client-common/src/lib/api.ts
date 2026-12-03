import { API, APIParams, APIPath, APIResponse } from 'common/api/schema'
import {
  BaseApiCallOptions,
  baseApiCall,
  formatApiCall,
} from 'common/util/api'
export { APIError } from 'common/api/utils'

// Calls from the browser, as the signed-in User: the session cookie goes
// with every same-origin request, so there is no token to wait for.

export async function callApi(
  url: string,
  method: 'POST' | 'PUT' | 'GET',
  params?: any,
  options?: BaseApiCallOptions
) {
  return baseApiCall(url, method, params, options)
}

export type apiWithoutAuth<P extends APIPath> = (
  path: P,
  params: APIParams<P>
) => Promise<APIResponse<P>>

/** Calls an endpoint of common/api/schema.ts. */
export async function apiCall<P extends APIPath>(
  path: P,
  params: APIParams<P> = {},
  options?: BaseApiCallOptions
) {
  const { url, rest } = formatApiCall(path, params)
  return (await callApi(
    url,
    API[path].method,
    rest,
    options
  )) as Promise<APIResponse<P>>
}
