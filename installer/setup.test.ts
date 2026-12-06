import { env } from 'cloudflare:workers'
import { runDurableObjectAlarm } from 'cloudflare:test'
import { afterEach, expect, test, vi } from 'vitest'

import worker from './index'

const origin = 'https://installer.example.test'
const zone = {
  name: 'example.net',
  id: 'zone-id',
  account: { name: 'Example <Markets>', id: 'account-id' },
}
const domain = 'maniflare-mail.example.net'
const domains = '/client/v4/zones/zone-id/email/sending/subdomains'
const sender = (enabled: boolean, name = domain) => ({
  name,
  tag: name + '-tag',
  enabled,
})

function request(
  path: string,
  options: {
    cookie?: string
    body?: Record<string, string>
    site?: string
    ip?: string
  } = {}
) {
  const { cookie, body, site = origin, ip } = options
  return worker.fetch(
    new Request(origin + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(cookie && { Cookie: cookie }),
        ...(body && { Origin: site }),
        ...(ip && { 'CF-Connecting-IP': ip }),
      },
      body: body && new URLSearchParams(body),
    }),
    env
  )
}

async function start() {
  const response = await request('/start', { body: {} })
  expect(response.status).toBe(303)
  const authorization = new URL(response.headers.get('Location') ?? '')
  const setCookie = response.headers.get('Set-Cookie') ?? ''
  expect(setCookie).toContain('Secure; HttpOnly; SameSite=Lax')
  const cookie = setCookie.split(';')[0]
  const callback =
    '/cloudflare/callback?state=' + authorization.searchParams.get('state')
  return { authorization, cookie, callback }
}

async function connect() {
  const session = await start()
  const response = await request(session.callback + '&code=local-code', {
    cookie: session.cookie,
  })
  expect(response.headers.get('Location')).toBe('/setup')
  return session
}

const envelope = (result: unknown, cursor?: string) =>
  Response.json({
    success: true,
    result,
    ...(cursor !== undefined && { result_info: { cursor } }),
  })

// Every outbound call goes through the real Request constructor, so the
// installer's fetch options are checked by workerd as they would be in
// production. Assertions in a handler surface as the installer's 502.
function mockCloudflare(
  options: {
    token?: () => Response
    list?: (url: URL, reads: number) => Response
    create?: () => Response
  } = {}
) {
  const calls = { token: 0, list: 0, create: 0 }
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (url.pathname === '/oauth2/token') {
      calls.token++
      expect(url.origin).toBe('https://dash.cloudflare.com')
      expect(request.method).toBe('POST')
      const body = new URLSearchParams(await request.text())
      expect(body.get('code')).toBe('local-code')
      expect(body.get('code_verifier')).toMatch(/^[a-f0-9]{64}$/)
      return (
        options.token?.() ??
        Response.json({ access_token: 'local-oauth-token', expires_in: 600 })
      )
    }
    expect(url.origin).toBe('https://api.cloudflare.com')
    expect(request.headers.get('Authorization')).toBe(
      'Bearer local-oauth-token'
    )
    if (url.pathname === '/client/v4/zones') {
      expect(url.searchParams.get('status')).toBe('active')
      expect(url.searchParams.get('type')).toBe('full')
      return envelope([zone])
    }
    expect(url.pathname).toBe(domains)
    if (request.method === 'POST') {
      calls.create++
      expect(await request.json()).toEqual({ name: domain })
      return options.create?.() ?? envelope(sender(false))
    }
    calls.list++
    return options.list?.(url, calls.list) ?? envelope([])
  })
  vi.stubGlobal('fetch', fetcher)
  return { calls, fetcher }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('new sender setup hands off to the pilot repository with three settings', async () => {
  const { calls } = mockCloudflare({
    list: (_, reads) => envelope(reads === 1 ? [] : [sender(true)]),
  })

  const { authorization, cookie, callback } = await start()
  expect(authorization.origin).toBe('https://dash.cloudflare.com')
  expect(authorization.searchParams.get('redirect_uri')).toBe(
    origin + '/cloudflare/callback'
  )
  expect(authorization.searchParams.get('code_challenge_method')).toBe('S256')
  expect(authorization.searchParams.get('scope')).toBe(
    'zone.read email-sending.write'
  )
  expect(
    (await request('/cloudflare/callback?state=wrong&code=bad', { cookie }))
      .status
  ).toBe(401)
  expect(
    (await request(callback + '&code=local-code', { cookie })).headers.get(
      'Location'
    )
  ).toBe('/setup')
  expect(
    (await request(callback + '&code=local-code', { cookie })).status
  ).toBe(401)

  const picker = await (await request('/setup', { cookie })).text()
  expect(picker).toContain('example.net · Example &lt;Markets&gt;')

  const form = { cookie, body: { zone: zone.id, confirm: 'yes' } }
  expect(
    (
      await request('/sender', {
        ...form,
        site: 'https://another.example.test',
      })
    ).status
  ).toBe(403)
  expect(calls.create).toBe(0)
  expect((await request('/sender', form)).headers.get('Location')).toBe(
    '/setup'
  )
  const pending = await (await request('/setup', { cookie })).text()
  expect(pending).toContain('Waiting for Email Sending')
  expect(pending).not.toContain('Open Cloudflare deploy')

  expect(
    (await request('/sender', { cookie, body: {} })).headers.get('Location')
  ).toBe('/setup')
  expect(calls.create).toBe(1)
  const page = await request('/setup', { cookie })
  const handoff = await page.text()
  expect(page.headers.get('Cache-Control')).toBe('no-store')
  expect(handoff).toContain('no-reply@' + domain)
  expect(handoff).toContain('BETTER_AUTH_SECRET')
  expect(handoff).toContain('INITIAL_ADMIN_EMAILS')
  expect(handoff).toContain(
    'https://deploy.workers.cloudflare.com/?url=https%3A%2F%2Fgithub.com%2Fexample%2Fmaniflare-pilot'
  )
  expect(handoff).not.toContain('local-oauth-token')
  const stub = env.SETUP_SESSIONS.get(
    env.SETUP_SESSIONS.idFromString(cookie.split('=')[1])
  )
  expect(await stub.current()).not.toHaveProperty('token')
  expect(await runDurableObjectAlarm(stub)).toBe(true)
  expect((await request('/setup', { cookie })).status).toBe(401)
})

test('pages keep the origin on form posts, which a null origin fails', async () => {
  // Under `no-referrer` a browser sends `Origin: null` on these same-origin
  // form posts, and the check below would refuse every one of them.
  const page = await request('/')
  expect(page.headers.get('Referrer-Policy')).toBe('same-origin')
  expect((await request('/start', { body: {}, site: 'null' })).status).toBe(403)
})

test('denied authorization never exchanges a code or selects a domain', async () => {
  const { fetcher } = mockCloudflare()
  const { cookie, callback } = await start()
  const denial = await request(callback + '&error=access_denied', { cookie })
  expect(denial.status).toBe(403)
  expect(await denial.text()).toContain('Cloudflare access was not granted')
  expect(
    (
      await request('/sender', {
        cookie,
        body: { zone: zone.id, confirm: 'yes' },
      })
    ).status
  ).toBe(401)
  expect(fetcher).not.toHaveBeenCalled()
})

test('a failed token exchange asks to connect again and logs no credentials', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { calls } = mockCloudflare({
    token: () => new Response(null, { status: 500 }),
  })
  const { cookie, callback } = await start()
  const failed = await request(callback + '&code=local-code', { cookie })
  expect(calls.token).toBe(1)
  expect(failed.status).toBe(502)
  const text = await failed.text()
  expect(text).toContain('Connect to Cloudflare again')
  expect(text).not.toContain('Return to /setup')
  const logged = JSON.stringify(errors.mock.calls)
  expect(logged).toContain('/cloudflare/callback')
  expect(logged).toContain('500')
  expect(logged).not.toContain('local-code')
  expect(logged).not.toContain(
    new URL(origin + callback).searchParams.get('state')
  )
})

test('a session cookie this installer did not issue reads as expired', async () => {
  const response = await request('/setup', {
    cookie: '__Host-maniflare-deploy=' + 'a'.repeat(64),
  })
  expect(response.status).toBe(401)
  expect(await response.text()).toContain('Setup expired')
})

test('an existing sender is reused after Cloudflare reports a concurrent create', async () => {
  const { calls } = mockCloudflare({
    create: () => new Response(null, { status: 409 }),
    list: (_, reads) => envelope(reads === 1 ? [] : [sender(true)]),
  })
  const { cookie } = await connect()
  const denied = await request('/sender', {
    cookie,
    body: { zone: 'foreign-zone', confirm: 'yes' },
  })
  expect(denied.status).toBe(400)
  expect(calls.list).toBe(0)
  const selected = await request('/sender', {
    cookie,
    body: { zone: zone.id, confirm: 'yes' },
  })
  expect(selected.status).toBe(303)
  expect(await (await request('/setup', { cookie })).text()).toContain(
    'Open Cloudflare deploy'
  )
})

test('a domain Cloudflare refuses to send from can be replaced', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { calls } = mockCloudflare({
    create: () => new Response(null, { status: 400 }),
  })
  const { cookie } = await connect()
  const refused = await request('/sender', {
    cookie,
    body: { zone: zone.id, confirm: 'yes' },
  })
  expect(refused.status).toBe(502)
  expect(calls.create).toBe(1)
  const setup = await (await request('/setup', { cookie })).text()
  expect(setup).toContain('Choose a sending domain')
  expect(setup).not.toContain('Waiting for Email Sending')
})

test('sending subdomains are read past the first page', async () => {
  const { calls } = mockCloudflare({
    list: (url) =>
      url.searchParams.get('cursor') === 'next'
        ? envelope([sender(true)], '')
        : envelope([sender(true, 'other.example.net')], 'next'),
  })
  const { cookie } = await connect()
  const selected = await request('/sender', {
    cookie,
    body: { zone: zone.id, confirm: 'yes' },
  })
  expect(selected.status).toBe(303)
  expect(calls).toMatchObject({ list: 2, create: 0 })
  expect(await (await request('/setup', { cookie })).text()).toContain(
    'Open Cloudflare deploy'
  )
})

test('setup starts are limited per address', async () => {
  const ip = '203.0.113.9'
  for (let i = 0; i < 10; i++) {
    expect((await request('/start', { body: {}, ip })).status).toBe(303)
  }
  const limited = await request('/start', { body: {}, ip })
  expect(limited.status).toBe(429)
  expect(limited.headers.get('Set-Cookie')).toBeNull()
  expect(
    (await request('/start', { body: {}, ip: '203.0.113.10' })).status
  ).toBe(303)
})
