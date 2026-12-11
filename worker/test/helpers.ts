import { env } from 'cloudflare:test'
import { exports } from 'cloudflare:workers'
import { expect, vi } from 'vitest'

import { API, type APIPath } from 'common/api/schema'
import { pathWithPrefix } from 'common/api/utils'
import { insertSql } from 'shared/db/write'

// Requests through the Worker, sign-in through the emailed (here: logged)
// code, and fixtures written straight to D1. Each test file gets its own
// migrated database.

export const ORIGIN = 'https://maniflare.test'
/** Signs in as an Admin without an Invitation (INITIAL_ADMIN_EMAILS). */
export const OPERATOR = 'operator@example.test'

let requestCount = 0
const logged: unknown[] = []

export type Init = {
  body?: unknown
  cookie?: string
  headers?: Record<string, string>
  method?: string
}

export function call(path: string, init: Init = {}) {
  requestCount++
  return exports.default.fetch(
    new Request(ORIGIN + path, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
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

/**
 * Calls an endpoint of common/api/schema.ts as `who`, the way the web client
 * does (common/util/api.ts): path params filled in, GET props in the query
 * string with arrays as repeated `key[]`, other props as a JSON body.
 */
export function apiCall(
  who: { cookie: string } | null,
  name: APIPath,
  props: Record<string, unknown> = {}
) {
  const { method } = API[name]
  const rest = { ...props }
  const path = pathWithPrefix(name).replace(/:(\w+)/g, (_, key: string) => {
    const value = rest[key]
    delete rest[key]
    return encodeURIComponent(String(value))
  })
  const cookie = who?.cookie
  if (method !== 'GET')
    return call(`/api/${path}`, { cookie, method, body: rest })
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(rest)) {
    if (value === undefined) continue
    if (Array.isArray(value))
      for (const item of value) query.append(`${key}[]`, String(item))
    else query.set(key, String(value))
  }
  const qs = query.toString()
  return call(`/api/${path}${qs ? `?${qs}` : ''}`, { cookie })
}

/** The response body, after checking its status. */
export async function json<T = any>(
  response: Response,
  status = 200
): Promise<T> {
  const body = await response.text()
  expect(response.status, body).toBe(status)
  return JSON.parse(body)
}

/**
 * Records what the Worker logs, so tests can read the sign-in codes and
 * emails it would have sent. Call once at the top of a test file.
 */
export function captureLogs() {
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    for (const arg of args) {
      try {
        logged.push(typeof arg === 'string' ? JSON.parse(arg) : arg)
      } catch {
        logged.push(arg)
      }
    }
  })
}

export const logsOf = (message: string) =>
  logged.filter(
    (entry): entry is Record<string, string> =>
      typeof entry === 'object' &&
      entry !== null &&
      (entry as { message?: string }).message === message
  )

export const codesFor = (email: string) =>
  logsOf('sign-in code').filter((entry) => entry.email === email)

/** Asks for a code, from a sign-in page whose `next` is `next`, if given. */
export async function requestCode(email: string, next?: string) {
  const before = codesFor(email).length
  const query = next ? `?next=${encodeURIComponent(next)}` : ''
  await json(
    await call(`/api/auth/email-otp/send-verification-otp${query}`, {
      body: { email, type: 'sign-in' },
    })
  )
  return { before }
}

/** The code sent after `requestCode`, which goes out in the background. */
export const sentCode = (email: string, before: number) =>
  vi.waitFor(
    () => {
      const codes = codesFor(email)
      if (codes.length <= before) throw new Error(`No code sent to ${email}`)
      return codes[codes.length - 1].code
    },
    { timeout: 2000 }
  )

/** Lets background work finish before checking that nothing was sent. */
export const settle = () => new Promise((resolve) => setTimeout(resolve, 200))

export function verify(email: string, otp: string) {
  return call('/api/auth/sign-in/email-otp', { body: { email, otp } })
}

/** Signs in with the code the Worker logged, and returns the session cookie. */
export async function signIn(email: string) {
  const { before } = await requestCode(email)
  const response = await verify(email, await sentCode(email, before))
  await json(response)
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')
}

export type Member = { id: string; username: string; cookie: string }

let operator: Promise<Member> | undefined

/** The Operator, signed in and onboarded as an Admin (once per file). */
export function operatorMember() {
  operator ??= (async () => {
    const cookie = await signIn(OPERATOR)
    const { user } = await json(
      await call('/api/createuser', { cookie, body: { username: 'operator' } })
    )
    return { id: user.id, username: user.username, cookie }
  })()
  return operator
}

/**
 * A User invited by the Operator, signed in and onboarded. Each call makes a
 * new User, so give each a username of its own.
 */
export async function member(
  username: string,
  invitation: { startingMana?: number; role?: 'admin' | 'mod' } = {}
): Promise<Member> {
  const admin = await operatorMember()
  const email = `${username.toLowerCase()}@example.test`
  await json(
    await call('/api/admin-create-invitation', {
      cookie: admin.cookie,
      body: { email, ...invitation },
    })
  )
  const cookie = await signIn(email)
  const { user } = await json(
    await call('/api/createuser', { cookie, body: { username } })
  )
  return { id: user.id, username: user.username, cookie }
}

/** Writes fixture rows straight to D1, encoded as the app writes them. */
export async function seed(
  table: string,
  rows: Record<string, unknown> | Record<string, unknown>[]
) {
  const list = Array.isArray(rows) ? rows : [rows]
  const statements = insertSql(table, list)
  if (statements.length)
    await env.DB.batch(statements.map((sql) => env.DB.prepare(sql)))
}
