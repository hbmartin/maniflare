import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from 'cloudflare:test'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import {
  AUTOMATIC_SIGN_IN_HEADER,
  readSignInLink,
  SIGN_IN_ACCOUNT_DEACTIVATED,
  SIGN_IN_CONFIRMATION_REQUIRED,
  SIGN_IN_INVITATION_REQUIRED,
  SIGN_IN_REQUEST_HEADER,
} from 'common/auth/sign-in-link'
import type { Env } from 'shared/runtime/env'
import { createFetchHandler } from '../fetch'

import {
  call,
  captureLogs,
  codesFor,
  json,
  logsOf,
  OPERATOR,
  ORIGIN,
  requestCode,
  sentCode,
  settle,
  signIn,
  verify,
} from './helpers'

// Members-only sign-in, end to end through the Worker: the Operator's
// bootstrap, Invitations, onboarding, Deactivation and personal API keys.
// The steps share one database and run in order.

const authUserCount = async (email: string) =>
  (
    await env.DB.prepare(`select count(*) as n from auth_user where email = ?`)
      .bind(email)
      .first<{ n: number }>()
  )?.n

beforeAll(captureLogs)

describe('membership', () => {
  let operatorCookie: string
  let bobCookie: string

  it('refuses the API without a session', async () => {
    await json(await call('/api/v0/me'), 401)
  })

  it('lets the Operator sign in and onboard as an Admin', async () => {
    operatorCookie = await signIn(OPERATOR)

    const pending = await json(
      await call('/api/v0/me', { cookie: operatorCookie }),
      403
    )
    expect(pending.details).toEqual({ onboarding: true })

    const { user } = await json(
      await call('/api/createuser', {
        cookie: operatorCookie,
        body: { username: 'operator' },
      })
    )
    expect(user).toMatchObject({ username: 'operator', balance: 1000 })

    const me = await json(await call('/api/v0/me', { cookie: operatorCookie }))
    expect(me).toMatchObject({
      username: 'operator',
      balance: 1000,
      totalDeposits: 1000,
      isAdmin: true,
    })
  })

  it('emails a link that signs in with the code and comes back to next', async () => {
    const next = '/operator/will-it-rain?tab=trades'
    const requestId = '0123456789abcdef0123456789abcdef'
    const before = codesFor(OPERATOR).length
    await json(
      await call(
        `/api/auth/email-otp/send-verification-otp?next=${encodeURIComponent(
          next
        )}`,
        {
          body: { email: OPERATOR, type: 'sign-in' },
          headers: { [SIGN_IN_REQUEST_HEADER]: requestId },
        }
      )
    )
    const code = await sentCode(OPERATOR, before)
    const url = new URL(codesFor(OPERATOR).at(-1)!.url)
    // Everything is in the fragment, which browsers keep to themselves.
    expect(url.origin + url.pathname + url.search).toBe(`${ORIGIN}/sign-in`)
    const link = readSignInLink(url.hash)
    expect(link).toEqual({ email: OPERATOR, code, next, requestId })

    const response = await call('/api/auth/sign-in/email-otp', {
      body: { email: link!.email, otp: link!.code },
      cookie: operatorCookie,
      headers: { [AUTOMATIC_SIGN_IN_HEADER]: '1' },
    })
    await json(response)
    expect(response.headers.getSetCookie().join()).toContain('session_token')
    // The link and the code are one credential: either works once.
    await json(await verify(OPERATOR, code), 400)

    // A next off this site never makes it into the link.
    for (const offSite of ['https://evil.test/', '//evil.test']) {
      const sent = await requestCode(OPERATOR, offSite)
      await sentCode(OPERATOR, sent.before)
      const { hash } = new URL(codesFor(OPERATOR).at(-1)!.url)
      expect(new URLSearchParams(hash.slice(1)).has('next')).toBe(false)
      expect(readSignInLink(hash)?.requestId).toBeUndefined()
    }
  })

  it('lets an Admin invite someone, who signs in and picks a username', async () => {
    const invitation = await json(
      await call('/api/admin-create-invitation', {
        cookie: operatorCookie,
        body: { email: 'Bob@Example.test', startingMana: 500 },
      })
    )
    expect(invitation).toMatchObject({
      email: 'bob@example.test',
      startingMana: 500,
      role: null,
      deliveryStatus: 'logged',
      lastSentTime: null,
    })
    expect(logsOf('invitation').map((entry) => entry.email)).toContain(
      'bob@example.test'
    )
    const resent = await json(
      await call('/api/admin-send-invitation', {
        cookie: operatorCookie,
        body: { id: invitation.id },
      })
    )
    expect(resent).toMatchObject({
      deliveryStatus: 'logged',
      lastSentTime: null,
    })

    bobCookie = await signIn('bob@example.test')
    await json(
      await call('/api/createuser', {
        cookie: bobCookie,
        body: { username: 'OPERATOR' },
      }),
      403
    )
    const { user } = await json(
      await call('/api/createuser', {
        cookie: bobCookie,
        body: { username: 'bob', name: 'Bob' },
      })
    )
    expect(user).toMatchObject({ username: 'bob', name: 'Bob', balance: 500 })

    const me = await json(await call('/api/v0/me', { cookie: bobCookie }))
    expect(me).toMatchObject({ username: 'bob', isAdmin: false })

    const [accepted] = await json(
      await call('/api/admin-invitations', { cookie: operatorCookie })
    )
    expect(accepted).toMatchObject({
      email: 'bob@example.test',
      acceptedUserId: me.id,
    })

    const txn = await env.DB.prepare(
      `select from_type, amount, category from txns where to_id = ?`
    )
      .bind(me.id)
      .first()
    expect(txn).toEqual({
      from_type: 'BANK',
      amount: 500,
      category: 'SIGNUP_BONUS',
    })
  })

  it('requires confirmation before automatic link sign-in switches accounts', async () => {
    const email = 'bob@example.test'
    const { before } = await requestCode(email)
    const otp = await sentCode(email, before)
    const path = '/api/auth/sign-in/email-otp'
    const request = { cookie: operatorCookie, body: { email, otp } }

    const blocked = await call(path, {
      ...request,
      headers: { [AUTOMATIC_SIGN_IN_HEADER]: '1' },
    })
    expect(await json(blocked, 409)).toMatchObject({
      code: SIGN_IN_CONFIRMATION_REQUIRED,
    })
    expect(blocked.headers.getSetCookie()).toEqual([])
    expect(
      await json(await call('/api/v0/me', { cookie: operatorCookie }))
    ).toMatchObject({ username: 'operator' })

    const confirmed = await call(path, request)
    expect(await json(confirmed)).toMatchObject({ user: { email } })
    expect(confirmed.headers.getSetCookie().join()).toContain('session_token')
    await json(await verify(email, otp), 400)
  })

  it('keeps an invitation available for Admin recovery after an uncertain send', async () => {
    const send = vi.fn(() =>
      Promise.reject(new Error('Email Service unavailable'))
    )
    const unavailable: Env = {
      ...(env as unknown as Env),
      EMAIL_DELIVERY: 'email',
      EMAIL_FROM: 'no-reply@example.test',
      EMAIL: { send },
    }
    const handle = createFetchHandler()
    const post = async (path: string, body: Record<string, string>) => {
      const ctx = createExecutionContext()
      const response = await handle(
        new Request(ORIGIN + path, {
          method: 'POST',
          headers: {
            origin: ORIGIN,
            'content-type': 'application/json',
            cookie: operatorCookie,
          },
          body: JSON.stringify(body),
        }),
        unavailable,
        ctx
      )
      await waitOnExecutionContext(ctx)
      return response
    }
    const invitation = await json(
      await post('/api/admin-create-invitation', {
        email: 'retry@example.test',
      })
    )
    expect(invitation).toMatchObject({
      deliveryStatus: 'needs-admin',
      lastSentTime: null,
    })
    await json(
      await post('/api/resend-my-invitation', { id: invitation.id }),
      409
    )
    expect(send).toHaveBeenCalledTimes(1)
    await json(
      await post('/api/admin-send-invitation', { id: invitation.id }),
      503
    )
    expect(send).toHaveBeenCalledTimes(2)
    const invitations = await json(
      await call('/api/admin-invitations', { cookie: operatorCookie })
    )
    expect(invitations).toContainEqual(
      expect.objectContaining({
        id: invitation.id,
        lastSentTime: null,
        acceptedTime: null,
        revokedTime: null,
      })
    )
  })

  it('keeps Admin endpoints to Admins', async () => {
    await json(
      await call('/api/admin-create-invitation', {
        cookie: bobCookie,
        body: { email: 'eve@example.test' },
      }),
      403
    )
  })

  it('sends no code to an uninvited email and creates no account for it', async () => {
    const { before } = await requestCode('stranger@example.test')
    await settle()
    expect(codesFor('stranger@example.test')).toHaveLength(before)
    await json(await verify('stranger@example.test', '000000'), 400)
    expect(await authUserCount('stranger@example.test')).toBe(0)
  })

  it('creates no account once the Invitation is revoked, even with a sent code', async () => {
    const invitation = await json(
      await call('/api/admin-create-invitation', {
        cookie: operatorCookie,
        body: { email: 'dave@example.test', send: false },
      })
    )
    expect(invitation).not.toHaveProperty('deliveryStatus')
    const { before } = await requestCode('dave@example.test')
    const code = await sentCode('dave@example.test', before)

    const revoked = await json(
      await call('/api/admin-revoke-invitation', {
        cookie: operatorCookie,
        body: { id: invitation.id },
      })
    )
    expect(revoked.revokedTime).toEqual(expect.any(Number))

    const response = await verify('dave@example.test', code)
    expect(await json(response, 403)).toMatchObject({
      code: SIGN_IN_INVITATION_REQUIRED,
      message: 'This email has no invitation',
    })
    expect(await authUserCount('dave@example.test')).toBe(0)
  })

  it('sends no more codes to an invitee who signed in, once revoked', async () => {
    const invitation = await json(
      await call('/api/admin-create-invitation', {
        cookie: operatorCookie,
        body: { email: 'erin@example.test', send: false },
      })
    )
    // Signed in, so with an account, but not yet a User.
    const erinCookie = await signIn('erin@example.test')
    expect(await authUserCount('erin@example.test')).toBe(1)
    await json(
      await call('/api/admin-revoke-invitation', {
        cookie: operatorCookie,
        body: { id: invitation.id },
      })
    )

    const { before } = await requestCode('erin@example.test')
    await settle()
    expect(codesFor('erin@example.test')).toHaveLength(before)
    const onboarding = await call('/api/createuser', {
      cookie: erinCookie,
      body: { username: 'erin' },
    })
    expect(onboarding.ok).toBe(false)
  })

  it('shuts out a Deactivated User at once', async () => {
    const { before } = await requestCode('bob@example.test')
    const code = await sentCode('bob@example.test', before)

    await env.DB.prepare(
      `update users set deactivated_time = ? where username = 'bob'`
    )
      .bind(Date.now())
      .run()

    // The existing session no longer works,
    await json(await call('/api/v0/me', { cookie: bobCookie }), 403)
    // a code sent before Deactivation doesn't sign in,
    expect(
      await json(await verify('bob@example.test', code), 403)
    ).toMatchObject({
      code: SIGN_IN_ACCOUNT_DEACTIVATED,
      message: 'This account is deactivated',
    })
    // and no new code is sent.
    const after = await requestCode('bob@example.test')
    await settle()
    expect(codesFor('bob@example.test')).toHaveLength(after.before)
  })

  it('accepts a personal API key as the User', async () => {
    const created = await json(
      await call('/api/auth/api-key/create', {
        cookie: operatorCookie,
        body: { name: 'scripts' },
      })
    )
    expect(created.key).toMatch(/^mf_/)

    const me = await json(
      await call('/api/v0/me', {
        headers: { authorization: `Key ${created.key}` },
      })
    )
    expect(me.username).toBe('operator')

    await json(
      await call('/api/v0/me', { headers: { authorization: 'Key mf_nope' } }),
      401
    )

    // A key can't make another, or reach anything else under /api/auth.
    const keyHeaders: Record<string, string>[] = [
      { authorization: `Key ${created.key}` },
      { 'x-api-key': created.key },
    ]
    for (const headers of keyHeaders) {
      await json(
        await call('/api/auth/api-key/create', {
          headers,
          body: { name: 'more' },
        }),
        403
      )
      await json(await call('/api/auth/get-session', { headers }), 403)
    }
    const { apiKeys } = await json(
      await call('/api/auth/api-key/list', { cookie: operatorCookie })
    )
    expect(apiKeys.map((k: { name: string }) => k.name)).toEqual(['scripts'])
  })

  it('signs in from next dev, which forwards with the page host', async () => {
    // pnpm dev: the page is on localhost:3000 and next dev forwards /api to
    // the API Worker with x-forwarded-host. better-auth checks the Origin.
    const sendCode = (headers: Record<string, string>) =>
      call('/api/auth/email-otp/send-verification-otp', {
        body: { email: OPERATOR, type: 'sign-in' },
        headers,
      })
    const page = 'http://localhost:3000'
    expect((await sendCode({ origin: page })).status).toBe(403)
    expect(
      (
        await sendCode({
          origin: page,
          'x-forwarded-host': 'localhost:3000',
          'x-forwarded-proto': 'http',
        })
      ).status
    ).toBe(200)
    await settle()
  })
})
