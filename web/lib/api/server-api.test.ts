import assert from 'node:assert/strict'
import type { GetServerSideProps, GetServerSidePropsContext } from 'next'
import { test, vi } from 'vitest'

import { SESSION_COOKIE_NAMES } from 'common/auth/session-cookie'
import { PAGE_ROUTE_HEADER } from 'common/util/route-pattern'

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

test('a page names its route for the Worker\'s metrics', async () => {
  answerWith({ status: 200, body: { id: 'u1' } })
  const ctx = {
    ...context('/alice/rain?tab=bets'),
    params: { username: 'alice', contractSlug: 'rain' },
  } as GetServerSidePropsContext
  await page(ctx)
  assert.equal(ctx.res.getHeader(PAGE_ROUTE_HEADER), '/[username]/[contractSlug]')
  vi.restoreAllMocks()
})

test('a page still fails when the API does', async () => {
  answerWith(DOWN)
  await assert.rejects(render(page, '/links'), { code: 503 })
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
