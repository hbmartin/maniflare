import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { GetServerSideProps, GetServerSidePropsContext } from 'next'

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
  body: { message: 'This account is deactivated', details: { deactivated: true } },
}
const ENDED = { status: 401, body: { message: 'Sign in to continue' } }
const DOWN = { status: 503, body: { message: 'Database unavailable' } }
const ONBOARDING = {
  status: 403,
  body: { message: 'Pick a username', details: { onboarding: true } },
}

function answerWith(
  t: TestContext,
  answer: { status: number; body: Record<string, unknown> }
) {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json(answer.body, { status: answer.status })
  )
}

const context = (resolvedUrl = '/home?q=rain') =>
  ({
    req: { headers: { cookie: 'maniflare.session_token=abc.def' } },
    res: { setHeader: () => {} },
    resolvedUrl,
    query: {},
  } as unknown as GetServerSidePropsContext)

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

test('a page sends an ended or deactivated session to sign-in', async (t) => {
  for (const answer of [ENDED, DEACTIVATED]) {
    answerWith(t, answer)
    assert.deepEqual(await render(page, '/links'), signInFor('/links'))
    t.mock.restoreAll()
  }
})

test('a page still fails when the API does', async (t) => {
  answerWith(t, DOWN)
  await assert.rejects(render(page, '/links'), { code: 503 })
})

test('Home gives the browser an ended or deactivated session to clear', async (t) => {
  for (const answer of [ENDED, DEACTIVATED]) {
    answerWith(t, answer)
    assert.deepEqual(await render(homePageProps), { props: { auth: null } })
    t.mock.restoreAll()
  }
})

test('Home leaves the User to the browser when the API fails', async (t) => {
  answerWith(t, DOWN)
  assert.deepEqual(await render(homePageProps), { props: {} })
})

test('Home sends an invitee to onboarding', async (t) => {
  answerWith(t, ONBOARDING)
  assert.deepEqual(await render(homePageProps), {
    redirect: {
      destination: '/onboarding?next=' + encodeURIComponent('/home?q=rain'),
      permanent: false,
    },
  })
})

test('a deactivated account has no session at sign-in or onboarding', async (t) => {
  answerWith(t, DEACTIVATED)
  assert.deepEqual(await render(signInPageProps), {
    props: { continueTo: null, session: 'none' },
  })
  assert.deepEqual(await render(onboardingPageProps), {
    redirect: { destination: '/sign-in', permanent: false },
  })
})
