import assert from 'node:assert/strict'
import type { GetServerSideProps, GetServerSidePropsContext } from 'next'
import { test, vi } from 'vitest'

import { SESSION_COOKIE_NAMES } from 'common/auth/session-cookie'

import {
  homePageProps,
  onboardingPageProps,
  signInPageProps,
  withServerApi,
} from './server-api'

// What pages rendered on the server make of the API's answer about the
// request's session.

const DEACTIVATED = {
  status: 403,
  body: {
    message: 'This account is deactivated',
    details: { deactivated: true },
  },
}
const ENDED = { status: 401, body: { message: 'Sign in to continue' } }
const DOWN = { status: 503, body: { message: 'Database unavailable' } }
const ONBOARDING = {
  status: 403,
  body: { message: 'Pick a username', details: { onboarding: true } },
}

function answerWith(answer: { status: number; body: Record<string, unknown> }) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json(answer.body, { status: answer.status })
  )
}

function context(resolvedUrl = '/home?q=rain', name = SESSION_COOKIE_NAMES[0]) {
  const headers = new Map<string, string | string[]>()
  return {
    req: { headers: { cookie: `${name}=abc.def` } },
    res: {
      getHeader: (key: string) => headers.get(key),
      setHeader: (key: string, value: string | string[]) =>
        headers.set(key, value),
    },
    resolvedUrl,
    query: {},
  } as unknown as GetServerSidePropsContext
}

function expectExpiredCookies(
  ctx: GetServerSidePropsContext,
  existing: string[] = []
) {
  assert.deepEqual(ctx.res.getHeader('Set-Cookie'), [
    ...existing,
    'maniflare.session_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
    '__Secure-maniflare.session_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure',
  ])
}

const render = (props: GetServerSideProps, resolvedUrl?: string) =>
  props(context(resolvedUrl))

const signInFor = (next: string) => ({
  redirect: {
    destination: '/sign-in?next=' + encodeURIComponent(next),
    permanent: false,
  },
})

const page = withServerApi(async (_ctx, api) => ({
  props: { user: await api('me', {}) },
}))

test('server page tests run without browser globals', () => {
  assert.equal(typeof window, 'undefined')
  assert.equal(typeof document, 'undefined')
})

test('a page sends an ended or deactivated session to sign-in', async () => {
  for (const answer of [ENDED, DEACTIVATED]) {
    answerWith(answer)
    for (const cookie of SESSION_COOKIE_NAMES) {
      const next = '/links?from=auth'
      const ctx = context(next, cookie)
      ctx.res.setHeader('Set-Cookie', ['theme=dark'])
      assert.deepEqual(await page(ctx), signInFor(next))
      expectExpiredCookies(ctx, ['theme=dark'])
      assert.equal(ctx.res.getHeader('Cache-Control'), 'private, no-store')
    }
    vi.restoreAllMocks()
  }
})

test('a page still fails when the API does', async () => {
  answerWith(DOWN)
  await assert.rejects(render(page, '/links'), { code: 503 })
})

test('a server-side auth redirect during client navigation loads a new document', async () => {
  const next = '/links?from=auth'
  for (const [answer, route] of [[ENDED, '/sign-in'], [ONBOARDING, '/onboarding']] as const) {
    answerWith(answer)
    const ctx = context(next)
    ctx.req.headers['x-nextjs-data'] = '1'
    assert.deepEqual(await page(ctx), {
      redirect: {
        destination: route + '?next=' + encodeURIComponent(next),
        permanent: false,
        basePath: false,
      },
    })
    vi.restoreAllMocks()
  }
})

test('Home gives the browser an ended or deactivated session to clear', async () => {
  for (const answer of [ENDED, DEACTIVATED]) {
    answerWith(answer)
    const ctx = context()
    assert.deepEqual(await homePageProps(ctx), { props: { auth: null } })
    expectExpiredCookies(ctx)
    vi.restoreAllMocks()
  }
})

test('Home seeds the default document without exposing market descriptions', async () => {
  const member = { id: 'member' }
  const details = [{ id: 'market', comments: 2, seen: false, bettors: [] }]
  // The market as its row read it: its answers from their table, at the
  // revision search reports, where search holds their stored copy.
  const answers = [{ id: 'answer', prob: 0.7 }]
  const row = { id: 'market', revision: 5, answersRevision: 5, answers }
  const needsYou = { toResolve: [], closingSoon: [] }
  const summary = { netWorth: 1000 }
  const latest = {
    bets: [],
    comments: [],
    newContracts: [{ id: 'new', description: 'A long description' }],
    relatedContracts: [],
    resolvedContracts: [],
    answerTexts: {},
    hasMore: false,
  }
  const latestShown = { ...latest, newContracts: [{ id: 'new', description: '' }] }
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (request) => {
    const url = new URL((request as Request).url)
    if (url.pathname === '/api/v0/me') return Response.json(member)
    if (url.pathname === '/api/home-needs-you') return Response.json(needsYou)
    if (url.pathname === '/api/home-summary') {
      // The instance's timezone, as the request has no timezone cookie.
      assert.ok(url.searchParams.get('timeZone'))
      return Response.json(summary)
    }
    if (url.pathname === '/api/v0/me/private')
      return Response.json({ id: 'member', blockedUserIds: ['blocked'] })
    if (url.pathname === '/api/v0/get-site-activity') {
      // Latest in the club leaves out whom the Member blocked.
      assert.deepEqual(url.searchParams.getAll('blockedUserIds[]'), ['blocked'])
      return Response.json(latest)
    }
    if (url.pathname === '/api/market-cards') {
      assert.deepEqual(await (request as Request).json(), { mode: 'page' })
      return Response.json({ memberId: member.id, cards: [], missingIds: [] })
    }
    if (url.pathname === '/api/market-row-snapshots') {
      assert.deepEqual(await (request as Request).json(), { ids: ['market'] })
      return Response.json({ rows: [row], heldIds: [], details })
    }
    assert.equal(url.pathname, '/api/search-markets-full')
    assert.equal(url.searchParams.get('sort'), 'newest')
    assert.equal(url.searchParams.get('filter'), 'open')
    assert.equal(url.searchParams.get('limit'), '40')
    return Response.json([
      {
        id: 'market',
        description: 'A long description',
        revision: 5,
        answers: [{ id: 'answer', prob: 0.5 }],
      },
    ])
  })
  const url = '/home?s=newest&f=open&ct=ALL&hb=0'
  const response = await render(homePageProps, url)
  assert('props' in response)
  const props = await response.props
  assert.deepEqual(props.auth, member)
  assert.equal(props.initialMarkets?.memberId, member.id)
  assert.deepEqual(props.initialMarkets?.contracts, [{ ...row, description: '' }])
  assert.equal(props.initialMarkets?.shouldLoadMore, false)
  // What the rows show besides, Needs you, Your line and Latest in the club
  // come in the same batch.
  assert.deepEqual(props.rowDetails, details)
  assert.deepEqual(props.needsYou, needsYou)
  assert.deepEqual(props.summary, summary)
  assert.deepEqual(props.latest, latestShown)
  assert.equal(props.getStartedDismissed, undefined)

  // A client navigation gets everything but the list.
  const client = context(url)
  client.req.headers['x-nextjs-data'] = '1'
  assert.deepEqual(await homePageProps(client), {
    props: { auth: member, needsYou, summary, latest: latestShown },
  })
  assert.equal(fetch.mock.calls.length, 12)

  const pilot = context(url)
  pilot.req.headers.cookie += '; maniflare-market-cards=1'
  const before = fetch.mock.calls.length
  const result = await homePageProps(pilot)
  assert('props' in result)
  const seeded = await result.props
  assert.equal(seeded.cardPilot?.memberId, member.id)
  assert.deepEqual(seeded.cardPilot?.initial, { memberId: member.id, cards: [], missingIds: [] })
  assert.equal(seeded.initialMarkets, undefined)
  assert.equal(seeded.rowDetails, undefined)
  assert(
    !fetch.mock.calls.slice(before).some(([request]) =>
      /market-row-snapshots|search-markets-full/.test((request as Request).url)
    )
  )
  assert.equal(fetch.mock.calls.length - before, 6)
})

test('Home leaves out Get started for a Member who dismissed it in this browser', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (request) =>
    new URL((request as Request).url).pathname === '/api/v0/me'
      ? Response.json({ id: 'member' })
      : Response.json(DOWN.body, { status: DOWN.status })
  )
  const dismissed = context('/home')
  dismissed.req.headers.cookie += '; maniflare-get-started-dismissed=other.member'
  assert.deepEqual(await homePageProps(dismissed), {
    props: { auth: { id: 'member' }, getStartedDismissed: true },
  })
})

test('Home renders Get started and Needs you as the Member left them in this browser', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (request) =>
    new URL((request as Request).url).pathname === '/api/v0/me'
      ? Response.json({ id: 'member' })
      : Response.json(DOWN.body, { status: DOWN.status })
  )
  const left = context('/home')
  left.req.headers.cookie +=
    '; maniflare-get-started-folded=member; maniflare-needs-you-open=other.member'
  assert.deepEqual(await homePageProps(left), {
    props: { auth: { id: 'member' }, getStartedFolded: true, needsYouOpen: true },
  })

  // Opened by choice, it stays open on a phone too.
  const opened = context('/home')
  opened.req.headers.cookie += '; maniflare-get-started-open=member'
  assert.deepEqual(await homePageProps(opened), {
    props: { auth: { id: 'member' }, getStartedFolded: false },
  })

  // Another Member's choices in the same browser aren't theirs.
  const other = context('/home')
  other.req.headers.cookie += '; maniflare-get-started-folded=other; maniflare-needs-you-open=other'
  assert.deepEqual(await homePageProps(other), { props: { auth: { id: 'member' } } })
})

test('Home falls back to client search if the initial list is unavailable', async () => {
  const member = { id: 'member' }
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (request) =>
    new URL((request as Request).url).pathname === '/api/v0/me'
      ? Response.json(member)
      : Response.json(DOWN.body, { status: DOWN.status })
  )
  assert.deepEqual(await render(homePageProps, '/home'), { props: { auth: member } })
})

test('Home leaves the User to the browser when the API fails', async () => {
  answerWith(DOWN)
  assert.deepEqual(await render(homePageProps), { props: {} })
})

test('Home recovers from a plain-text upstream error without losing its HTTP status', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response('Bad gateway', { status: 502 })
  )
  const ctx = context()
  assert.deepEqual(await homePageProps(ctx), { props: {} })
  assert.equal(ctx.res.getHeader('Set-Cookie'), undefined)
  await assert.rejects(render(page, '/links'), { code: 502 })
})

test('Home leaves transport failures to the browser', async () => {
  const failure = new TypeError('Connection closed')
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(failure)
  const ctx = context()
  assert.deepEqual(await homePageProps(ctx), { props: {} })
  assert.equal(ctx.res.getHeader('Set-Cookie'), undefined)
  await assert.rejects(render(page, '/links'), { cause: failure })
})

test('Home sends an invitee to onboarding', async () => {
  answerWith(ONBOARDING)
  const ctx = context()
  assert.deepEqual(await homePageProps(ctx), {
    redirect: {
      destination: '/onboarding?next=' + encodeURIComponent('/home?q=rain'),
      permanent: false,
    },
  })
  assert.equal(ctx.res.getHeader('Set-Cookie'), undefined)
})

test('a deactivated account has no session at sign-in or onboarding', async () => {
  answerWith(DEACTIVATED)
  const signIn = context('/sign-in')
  assert.deepEqual(await signInPageProps(signIn), {
    props: { continueTo: null, session: 'none' },
  })
  expectExpiredCookies(signIn)
  const onboarding = context('/onboarding')
  assert.deepEqual(await onboardingPageProps(onboarding), {
    redirect: { destination: '/sign-in', permanent: false },
  })
  expectExpiredCookies(onboarding)
})

test('a client-side navigation to a page with a credential in its address loads it as a document', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch')
  const page = withServerApi(async () => ({ props: { rendered: true } }))
  const navigation = (resolvedUrl: string) => {
    const ctx = context(resolvedUrl)
    ;(ctx.req.headers as Record<string, string>)['x-nextjs-data'] = '1'
    return ctx
  }
  const reload = (destination: string) => ({
    redirect: { destination, permanent: false, basePath: false },
  })

  assert.deepEqual(await page(navigation('/link/secret-slug')), reload('/link/secret-slug'))
  assert.deepEqual(
    await signInPageProps(navigation('/sign-in?next=%2Fhome')),
    reload('/sign-in?next=%2Fhome')
  )
  assert.deepEqual(await onboardingPageProps(navigation('/onboarding')), reload('/onboarding'))
  const dataUrl = context('/link/other')
  ;(dataUrl.req as { url?: string }).url = '/_next/data/build/link/other.json'
  assert.deepEqual(await page(dataUrl), reload('/link/other'))
  assert.equal(fetchSpy.mock.calls.length, 0)

  // A document request renders, and other pages navigate in place.
  assert.deepEqual(await page(context('/link/secret-slug')), { props: { rendered: true } })
  assert.deepEqual(await page(navigation('/home')), { props: { rendered: true } })
})
