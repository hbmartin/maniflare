import { env } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { beforeAll, describe, expect, it, vi } from 'vitest'

// Members-only sign-in, end to end through the Worker: the Operator's
// bootstrap, Invitations, onboarding, Deactivation and personal API keys.
// The steps share one database and run in order.

const ORIGIN = 'https://maniflare.test'
const OPERATOR = 'operator@example.test'

let requestCount = 0
const logged: unknown[] = []

type Init = { body?: unknown; cookie?: string; headers?: Record<string, string> }

function call(path: string, init: Init = {}) {
  requestCount++
  return exports.default.fetch(
    new Request(ORIGIN + path, {
      method: init.body === undefined ? 'GET' : 'POST',
      headers: {
        origin: ORIGIN,
        'content-type': 'application/json',
        // A fresh address per request keeps better-auth's per-IP limits out of the way.
        'cf-connecting-ip': `10.0.${requestCount >> 8}.${requestCount & 255}`,
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...init.headers,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
  )
}

async function json<T = any>(response: Response, status = 200): Promise<T> {
  const body = await response.text()
  expect(response.status, body).toBe(status)
  return JSON.parse(body)
}

const logsOf = (message: string) =>
  logged.filter(
    (entry): entry is Record<string, string> =>
      typeof entry === 'object' &&
      entry !== null &&
      (entry as { message?: string }).message === message
  )

const codesFor = (email: string) =>
  logsOf('sign-in code').filter((entry) => entry.email === email)

async function requestCode(email: string) {
  const before = codesFor(email).length
  await json(
    await call('/api/auth/email-otp/send-verification-otp', {
      body: { email, type: 'sign-in' },
    })
  )
  return { before }
}

/** The code sent after `requestCode`, which goes out in the background. */
const sentCode = (email: string, before: number) =>
  vi.waitFor(
    () => {
      const codes = codesFor(email)
      if (codes.length <= before) throw new Error(`No code sent to ${email}`)
      return codes[codes.length - 1].code
    },
    { timeout: 2000 }
  )

/** Lets background work finish before checking that nothing was sent. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 200))

function verify(email: string, otp: string) {
  return call('/api/auth/sign-in/email-otp', { body: { email, otp } })
}

async function signIn(email: string) {
  const { before } = await requestCode(email)
  const response = await verify(email, await sentCode(email, before))
  await json(response)
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')
}

const authUserCount = async (email: string) =>
  (
    await env.DB.prepare(`select count(*) as n from auth_user where email = ?`)
      .bind(email)
      .first<{ n: number }>()
  )?.n

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    for (const arg of args) {
      try {
        logged.push(typeof arg === 'string' ? JSON.parse(arg) : arg)
      } catch {
        logged.push(arg)
      }
    }
  })
})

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
    })
    expect(invitation.lastSentTime).toEqual(expect.any(Number))
    expect(logsOf('invitation').map((entry) => entry.email)).toContain(
      'bob@example.test'
    )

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
    expect(txn).toEqual({ from_type: 'BANK', amount: 500, category: 'SIGNUP_BONUS' })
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
    expect(response.ok).toBe(false)
    expect(await authUserCount('dave@example.test')).toBe(0)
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
    expect((await verify('bob@example.test', code)).ok).toBe(false)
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
  })
})
