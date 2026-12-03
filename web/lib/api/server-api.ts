import type {
  GetServerSideProps,
  GetServerSidePropsContext,
  GetServerSidePropsResult,
} from 'next'
import { getCloudflareContext } from '@opennextjs/cloudflare'

import { API, type APIPath } from 'common/api/schema'
import { APIError, type ErrorCode } from 'common/api/utils'
import { appendQuery, formatApiCall, type ApiCaller } from 'common/util/api'

// The API for a page rendered on the server: the same endpoints the browser
// calls, as the User whose request it is. In the Worker it goes through the
// WORKER_SELF_REFERENCE binding, so the request never leaves Cloudflare; under
// `next dev` it goes to the API process (API_ORIGIN, default
// http://localhost:8787).

type Fetcher = { fetch(request: Request): Promise<Response> }

function selfFetcher(): Fetcher {
  try {
    const { env } = getCloudflareContext()
    const self = (env as { WORKER_SELF_REFERENCE?: Fetcher })
      .WORKER_SELF_REFERENCE
    if (self) return self
  } catch {
    // Not in a Worker: next dev without the Cloudflare context.
  }
  return { fetch: (request) => fetch(request) }
}

const apiOrigin = () => process.env.API_ORIGIN ?? 'http://localhost:8787'

/** Calls the API as the User of the request being rendered. */
export function serverApi(ctx: GetServerSidePropsContext): ApiCaller {
  return async (path, params) => {
    const { method } = API[path as APIPath]
    const { url, rest } = formatApiCall(path, params)
    const target = new URL(
      method === 'POST' ? url : appendQuery(url, rest),
      apiOrigin()
    )
    const response = await selfFetcher().fetch(
      new Request(target, {
        method,
        headers: headersFor(ctx),
        body: method === 'POST' ? JSON.stringify(rest) : undefined,
      })
    )
    const json = (await response.json()) as Record<string, any>
    if (!response.ok)
      throw new APIError(
        response.status as ErrorCode,
        json?.message,
        json?.details
      )
    return json as any
  }
}

// The request's cookie, and its address, which the API's rate limits read.
const headersFor = (ctx: GetServerSidePropsContext) => {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    cookie: ctx.req.headers.cookie ?? '',
  }
  const ip = ctx.req.headers['cf-connecting-ip']
  if (typeof ip === 'string') headers['cf-connecting-ip'] = ip
  return headers
}

/**
 * A page's getServerSideProps, given the API as the request's User. Pages
 * are never cached, since what they show depends on who asks. A request
 * without a session goes to sign-in, an invitee without a username to
 * onboarding, and a 404 from the API is the page's 404.
 */
export function withServerApi<P extends Record<string, any>>(
  fn: (
    ctx: GetServerSidePropsContext,
    api: ApiCaller
  ) => Promise<GetServerSidePropsResult<P>>
): GetServerSideProps<P> {
  return async (ctx) => {
    ctx.res.setHeader('Cache-Control', 'private, no-store')
    try {
      return await fn(ctx, serverApi(ctx))
    } catch (error) {
      if (!(error instanceof APIError)) throw error
      if (error.code === 401)
        return redirect(
          `/sign-in?next=${encodeURIComponent(ctx.resolvedUrl ?? '/')}`
        )
      if (
        error.code === 403 &&
        (error.details as { onboarding?: boolean } | undefined)?.onboarding
      )
        return redirect('/onboarding')
      if (error.code === 404) return { notFound: true }
      throw error
    }
  }
}

const redirect = (destination: string) => ({
  redirect: { destination, permanent: false },
})
