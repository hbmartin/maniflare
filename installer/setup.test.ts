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

function request(
  path: string,
  options: {
    cookie?: string
    body?: Record<string, string>
    site?: string
  } = {}
) {
  const { cookie, body, site = origin } = options
  return worker.fetch(
    new Request(origin + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        ...(cookie && { Cookie: cookie }),
        ...(body && { Origin: site }),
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

const envelope = (result: unknown) => Response.json({ success: true, result })

afterEach(() => vi.unstubAllGlobals())

test('new sender setup hands off to the pilot repository with three settings', async () => {
  let domainReads = 0
  let created = 0
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input))
    if (url.pathname === '/oauth2/token') {
      const body = new URLSearchParams(String(init?.body))
      expect(body.get('code')).toBe('local-code')
      expect(body.get('code_verifier')).toMatch(/^[a-f0-9]{64}$/)
      return Response.json({
        access_token: 'local-oauth-token',
        expires_in: 600,
      })
    }
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      'Bearer local-oauth-token'
    )
    if (url.pathname === '/client/v4/zones') {
      expect(url.searchParams.get('status')).toBe('active')
      expect(url.searchParams.get('type')).toBe('full')
      return envelope([zone])
    }
    expect(url.pathname).toBe(domains)
    if (init?.method === 'POST') {
      created++
      expect(JSON.parse(String(init.body))).toEqual({ name: domain })
      return envelope({ name: domain, tag: 'sender-id', enabled: false })
    }
    domainReads++
    return envelope(
      domainReads === 1
        ? []
        : [{ name: domain, tag: 'sender-id', enabled: true }]
    )
  })
  vi.stubGlobal('fetch', fetcher)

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
  expect(created).toBe(0)
  expect((await request('/sender', form)).headers.get('Location')).toBe(
    '/setup'
  )
  const pending = await (await request('/setup', { cookie })).text()
  expect(pending).toContain('Waiting for Email Sending')
  expect(pending).not.toContain('Open Cloudflare deploy')

  expect(
    (await request('/sender', { cookie, body: {} })).headers.get('Location')
  ).toBe('/setup')
  expect(created).toBe(1)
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

test('denied authorization never exchanges a code or selects a domain', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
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

test('an existing sender is reused after Cloudflare reports a concurrent create', async () => {
  let reads = 0
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path === '/oauth2/token') {
      return Response.json({
        access_token: 'local-oauth-token',
        expires_in: 600,
      })
    }
    if (path === '/client/v4/zones') return envelope([zone])
    expect(path).toBe(domains)
    if (init?.method === 'POST') return new Response(null, { status: 409 })
    reads++
    return envelope(
      reads === 1 ? [] : [{ name: domain, tag: 'sender-id', enabled: true }]
    )
  })
  vi.stubGlobal('fetch', fetcher)
  const { cookie, callback } = await start()
  expect(
    (await request(callback + '&code=local-code', { cookie })).status
  ).toBe(303)
  const denied = await request('/sender', {
    cookie,
    body: { zone: 'foreign-zone', confirm: 'yes' },
  })
  expect(denied.status).toBe(400)
  expect(reads).toBe(0)
  const selected = await request('/sender', {
    cookie,
    body: { zone: zone.id, confirm: 'yes' },
  })
  expect(selected.status).toBe(303)
  expect(await (await request('/setup', { cookie })).text()).toContain(
    'Open Cloudflare deploy'
  )
})
