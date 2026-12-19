import { keyBy } from 'lodash'
import type {
  GetServerSideProps,
  GetServerSidePropsContext,
  GetServerSidePropsResult,
} from 'next'

import { inProcessApi } from 'common/api/in-process'
import type { MarketCardPage } from 'common/api/market-card'
import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import { API, type APIPath, type APIResponse } from 'common/api/schema'
import {
  APIError,
  isEndedSessionError,
  isOnboardingError,
  type ErrorCode,
} from 'common/api/utils'
import {
  isUntrackedPage,
  onboardingPath,
  safeNext,
  signInPath,
} from 'common/auth/auth-pages'
import {
  cookieHeaderHasSession,
  SESSION_COOKIE_NAMES,
} from 'common/auth/session-cookie'
import { applyMarketRowData, type MarketRowDetails } from 'common/api/market-row'
import type { HomeSummary, NeedsYou } from 'common/home'
import { instanceTimezone } from 'common/instance-timezone'
import type { User } from 'common/user'
import { appendQuery, formatApiCall, type ApiCaller } from 'common/util/api'
import { latestActivityParams } from 'web/components/home/latest-items'
import { isDefaultMarketsSearchUrl } from 'web/components/search/search-query-state'
import type { InitialMarketPage } from 'web/components/search/use-search-results'
import { type HomeChoices, readHomeChoices } from 'web/lib/home-cookies'
import { readTimezoneCookie } from 'web/lib/member-timezone'

// The API for a page rendered on the server: the same endpoints the browser
// calls, as the User whose request it is. In the Worker the API runs
// in-process (common/api/in-process.ts), which readdresses the request to the
// page's own origin (worker/fetch.ts); under `next dev` the request goes to
// the API process (API_ORIGIN, default http://localhost:8787).

const apiFetch = (request: Request) => (inProcessApi() ?? fetch)(request)

const apiOrigin = () => process.env.API_ORIGIN ?? 'http://localhost:8787'

class ServerApiTransportError extends Error {}

/** Calls the API as the User of the request being rendered. */
function serverApi(ctx: GetServerSidePropsContext): ApiCaller {
  return async (path, params) => {
    const { method } = API[path as APIPath]
    const { url, rest } = formatApiCall(path, params)
    const target = new URL(
      method === 'POST' ? url : appendQuery(url, rest),
      apiOrigin()
    )
    const request = new Request(target, {
      method,
      headers: headersFor(ctx),
      body: method === 'POST' ? JSON.stringify(rest) : undefined,
    })
    let response: Response
    try {
      response = await apiFetch(request)
    } catch (cause) {
      throw new ServerApiTransportError('Could not reach the API', { cause })
    }

    if (!response.ok) {
      const body = (await response.json().catch(() => undefined)) as
        | { message?: unknown; details?: unknown }
        | undefined
      throw new APIError(
        response.status as ErrorCode,
        typeof body?.message === 'string'
          ? body.message
          : response.statusText || 'API request failed',
        body?.details
      )
    }
    return (await response.json()) as any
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
 * whose session has ended (or whose User is deactivated) goes to sign-in, an
 * invitee without a username to onboarding, and a 404 from the API is the
 * page's 404.
 */
export function withServerApi<P extends Record<string, any>>(
  fn: (
    ctx: GetServerSidePropsContext,
    api: ApiCaller
  ) => Promise<GetServerSidePropsResult<P>>
): GetServerSideProps<P> {
  return async (ctx) => {
    ctx.res.setHeader('Cache-Control', 'private, no-store')
    const reload = ownDocument(ctx)
    if (reload) return reload
    try {
      return await fn(ctx, serverApi(ctx))
    } catch (error) {
      if (!(error instanceof APIError)) throw error
      if (isEndedSessionError(error)) {
        expireSessionCookies(ctx)
        return redirect(signInPath(ctx.resolvedUrl), isClientNavigation(ctx))
      }
      if (isOnboardingError(error))
        return redirect(onboardingPath(ctx.resolvedUrl), isClientNavigation(ctx))
      if (error.code === 404) return { notFound: true }
      throw error
    }
  }
}

/**
 * Clears the session cookie the API rejected. A cookie is cleared by name,
 * whatever the browser holds when the response lands: if another tab signed
 * in while this request was in flight, its new session goes too. Accepted:
 * the window is one request and the cost is signing in again, and clearing
 * from the browser (leaveDeadSession) races the same way for longer.
 */
function expireSessionCookies(ctx: GetServerSidePropsContext) {
  if (!cookieHeaderHasSession(ctx.req.headers.cookie)) return
  const header = ctx.res.getHeader('Set-Cookie')
  const existing = Array.isArray(header)
    ? header
    : header
    ? [String(header)]
    : []
  const expired = SESSION_COOKIE_NAMES.map(
    (name) =>
      `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${
        name.startsWith('__Secure-') ? '; Secure' : ''
      }`
  )
  ctx.res.setHeader('Set-Cookie', [...existing, ...expired])
}

export type HomePageProps = {
  auth?: User | null
  cardPilot?: { memberId: string; renderedAt: number; initial?: MarketCardPage }
  initialMarkets?: InitialMarketPage
  rowDetails?: MarketRowDetails[]
  needsYou?: NeedsYou
  summary?: HomeSummary
  /** Latest in the club, without what the Member blocked. */
  latest?: APIResponse<'get-site-activity'>
} & HomeChoices

/**
 * Home's getServerSideProps: the signed-in User, so the page renders as them,
 * with Needs you and, for a document, the list's first page and what its rows
 * show, in one parallel batch. A session that has ended (or whose User is
 * deactivated) gives null, and the browser clears it and goes to sign-in,
 * replacing the history entry. If the API fails for a moment, the browser
 * loads the User instead, and anything else that failed.
 */
// A market's description can be long, and nothing on Home shows it.
const withoutDescriptions = (activity: APIResponse<'get-site-activity'>) => {
  const strip = <T extends { description: unknown }>(contracts: T[]) =>
    contracts.map((contract) => ({ ...contract, description: '' }))
  return {
    ...activity,
    newContracts: strip(activity.newContracts),
    relatedContracts: strip(activity.relatedContracts),
    resolvedContracts: strip(activity.resolvedContracts),
  }
}

export const homePageProps = withServerApi<HomePageProps>(async (ctx, api) => {
  try {
    const cookies = ctx.req.headers.cookie
    // Temporary comparison switch. Carry one decision through hydration and
    // client navigation, including visits with no server-rendered list.
    const pilot = cookies?.split(';').some((c) => c.trim() === 'maniflare-market-cards=1')
    const renderList = !isClientNavigation(ctx) && isDefaultMarketsSearchUrl(ctx.resolvedUrl)
    const firstPage =
      renderList && !pilot
        ? api('search-markets-full', {
            token: 'MANA',
            sort: 'newest',
            filter: 'open',
            limit: MARKET_LIST_PAGE_SIZE,
          }).then(
            async (contracts) => {
              // The rows' details read the page's markets, so they follow it.
              const snapshot = contracts.length
                ? await api('market-row-snapshots', { ids: contracts.map((c) => c.id) }).catch(
                    () => undefined
                  )
                : undefined
              // Each market as its row read it: search holds the stored copy
              // of a market's answers, the row read their table, with the
              // revision they were read at (Contract.answersRevision).
              const rows = keyBy(snapshot?.rows, 'id')
              return {
                contracts: contracts.map((c) => (rows[c.id] ? applyMarketRowData(c, rows[c.id]) : c)),
                details: snapshot?.details,
              }
            },
            () => undefined
          )
        : undefined
    // Your line, Get started and Latest in the club render with the page,
    // so nothing moves when they arrive. The day and week are the Member's,
    // as the browser keeps.
    const timeZone = readTimezoneCookie(cookies)?.timeZone ?? instanceTimezone()
    const [auth, page, needsYou, summary, latest, cards] = await Promise.all([
      api('me', {}),
      firstPage,
      api('home-needs-you', {}).catch(() => undefined),
      api('home-summary', { timeZone }).catch(() => undefined),
      api('me/private', {})
        .then((blocks) => api('get-site-activity', latestActivityParams(blocks)))
        .catch(() => undefined),
      pilot && renderList
        ? api('market-cards', { mode: 'page' }).catch(() => undefined)
        : undefined,
    ])
    return {
      props: {
        auth,
        ...(pilot && {
          cardPilot: {
            memberId: auth.id,
            renderedAt: Date.now(),
            ...(cards?.memberId === auth.id && { initial: cards }),
          },
        }),
        ...(page && {
          initialMarkets: {
            memberId: auth.id,
            contracts: page.contracts.map((contract) => ({ ...contract, description: '' })),
            shouldLoadMore: page.contracts.length === MARKET_LIST_PAGE_SIZE,
            renderedAt: Date.now(),
          },
        }),
        ...(page?.details && { rowDetails: page.details }),
        ...(needsYou && { needsYou }),
        ...(summary && { summary }),
        ...(latest && { latest: withoutDescriptions(latest) }),
        // How the Member left Get started and Needs you in this browser.
        ...readHomeChoices(cookies, auth.id),
      },
    }
  } catch (error) {
    if (isEndedSessionError(error)) {
      expireSessionCookies(ctx)
      return { props: { auth: null } }
    }
    if (
      error instanceof ServerApiTransportError ||
      (error instanceof APIError && error.code >= 500)
    )
      return { props: {} }
    throw error
  }
})

type PageSession = 'member' | 'invitee' | 'none' | 'unknown'

export type SignInPageProps = {
  continueTo: string | null
  session: PageSession
}

/**
 * The sign-in page's getServerSideProps: for a visitor who is signed in
 * already (they came back to the page, or kept a bookmark of it), where to
 * go on to instead of the form: `next`, or onboarding first for an invitee.
 * The page goes on by itself rather than being redirected here: only it can
 * see a sign-in link's fragment, which signs in afresh and carries its own
 * `next`.
 */
export const signInPageProps: GetServerSideProps<SignInPageProps> = async (
  ctx
) => {
  ctx.res.setHeader('Cache-Control', 'private, no-store')
  const reload = ownDocument(ctx)
  if (reload) return reload
  const { next } = ctx.query
  const session = await sessionOf(ctx)
  const continueTo =
    session === 'member'
      ? safeNext(next)
      : session === 'invitee'
      ? onboardingPath(next)
      : null
  return { props: { continueTo, session } }
}

/**
 * The onboarding page's getServerSideProps: a member who has a username
 * already goes on to `next`, and a visitor whose session has ended signs in
 * again, which brings an invitee back here on the way to `next`.
 */
export const onboardingPageProps: GetServerSideProps = async (ctx) => {
  ctx.res.setHeader('Cache-Control', 'private, no-store')
  const reload = ownDocument(ctx)
  if (reload) return reload
  const { next } = ctx.query
  switch (await sessionOf(ctx)) {
    case 'member':
      return redirect(safeNext(next))
    case 'none':
      return redirect(signInPath(next))
    default:
      return { props: {} }
  }
}

/**
 * What the API makes of the request's session. The cookie alone can't say:
 * trusting it would send a visitor whose session has ended round between
 * sign-in and the page they were going to.
 */
async function sessionOf(ctx: GetServerSidePropsContext): Promise<PageSession> {
  if (!cookieHeaderHasSession(ctx.req.headers.cookie)) return 'none'
  try {
    await serverApi(ctx)('me', {})
    return 'member'
  } catch (error) {
    if (isOnboardingError(error)) return 'invitee'
    // Ended, or its User deactivated: no session to go on with.
    if (isEndedSessionError(error)) {
      expireSessionCookies(ctx)
      return 'none'
    }
    // The API failing: the page shows as it is.
    return 'unknown'
  }
}

const redirect = (destination: string, newDocument = false) => ({
  redirect: { destination, permanent: false, ...(newDocument && { basePath: false as const }) },
})

/**
 * A page with a credential in its address (isUntrackedPage) renders only as
 * its own document, where no tracker loads (PageAnalytics). A tracker loaded
 * by an earlier page follows client-side navigations, so one to such a page,
 * by a link or by another page's redirect, is answered with a full page load
 * of it instead: Next loads a redirect outside its base path as a document.
 */
function ownDocument(ctx: GetServerSidePropsContext) {
  if (!isClientNavigation(ctx) || !isUntrackedPage(ctx.resolvedUrl)) return undefined
  return redirect(ctx.resolvedUrl, true)
}

/** A data request from Next's router in the browser, not a document request. */
const isClientNavigation = (ctx: GetServerSidePropsContext) =>
  ctx.req.headers['x-nextjs-data'] === '1' ||
  !!ctx.req.url?.startsWith('/_next/data/')
