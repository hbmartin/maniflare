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
const otherZone = { ...zone, name: 'example.org', id: 'other-zone-id' }
const domain = 'maniflare-mail.example.net'
const domains = (zoneId: string) =>
  `/client/v4/zones/${zoneId}/email/sending/subdomains`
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

const selectZone = (id = zone.id) => ({
  action: 'select',
  zone: id,
  confirm: 'yes',
})

function getSelectionId(page: string) {
  const match = /name="selectionId" value="([a-f0-9]{64})"/.exec(page)
  if (!match) throw new Error('Expected a sender selection in the form')
  return match[1]
}

const sessionStub = (cookie: string) =>
  env.SETUP_SESSIONS.get(env.SETUP_SESSIONS.idFromString(cookie.split('=')[1]))

let startCount = 0
async function start() {
  const response = await request('/start', {
    body: {},
    ip: '192.0.2.' + ++startCount,
  })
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
  expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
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
    zones?: (typeof zone)[]
    token?: () => Response
    list?: (url: URL, reads: number) => Response | Promise<Response>
    create?: () => Response
  } = {}
) {
  const calls = { token: 0, list: 0, create: 0 }
  const zones = options.zones ?? [zone]
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    if (url.pathname === '/oauth2/token') {
      calls.token++
      expect(url.origin).toBe('https://dash.cloudflare.com')
      expect(request.method).toBe('POST')
      const body = await request.formData()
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
      return envelope(zones)
    }
    const sendingZone = zones.find(
      (entry) => domains(entry.id) === url.pathname
    )
    if (!sendingZone) throw new Error('Unexpected Cloudflare endpoint')
    if (request.method === 'POST') {
      calls.create++
      expect(await request.json()).toEqual({
        name: 'maniflare-mail.' + sendingZone.name,
      })
      return options.create?.() ?? envelope(sender(false))
    }
    calls.list++
    return options.list?.(url, calls.list) ?? envelope([])
  })
  vi.stubGlobal('fetch', fetcher)
  return { calls, fetcher }
}

function pauseResponse() {
  let respond!: (value: Response) => void
  const response = new Promise<Response>((resolve) => {
    respond = resolve
  })
  return { response, respond }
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
  const invalid = await request('/cloudflare/callback?state=wrong&code=bad', {
    cookie,
  })
  expect(invalid.status).toBe(401)
  expect(invalid.headers.get('Referrer-Policy')).toBe('no-referrer')
  const authorized = await request(callback + '&code=local-code', { cookie })
  expect(authorized.headers.get('Location')).toBe('/setup')
  expect(authorized.headers.get('Referrer-Policy')).toBe('no-referrer')
  expect(
    (await request(callback + '&code=local-code', { cookie })).status
  ).toBe(401)

  const picker = await (await request('/setup', { cookie })).text()
  expect(picker).toContain('example.net · Example &lt;Markets&gt;')

  const form = { cookie, body: selectZone() }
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
    (
      await request('/sender', {
        cookie,
        body: { action: 'check', selectionId: getSelectionId(pending) },
      })
    ).headers.get('Location')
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
  const stub = sessionStub(cookie)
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
  expect(denial.headers.get('Referrer-Policy')).toBe('no-referrer')
  expect(await denial.text()).toContain('Cloudflare access was not granted')
  expect(
    (
      await request('/sender', {
        cookie,
        body: selectZone(),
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
  expect(failed.headers.get('Referrer-Policy')).toBe('no-referrer')
  const text = await failed.text()
  expect(text).toContain('Connect to Cloudflare again')
  expect(text).not.toContain('Return to /setup')
  expect(errors.mock.calls).toEqual([
    [
      'Installer request failed',
      {
        path: '/cloudflare/callback',
        operation: 'exchange-code',
        status: 500,
        category: 'provider',
      },
    ],
  ])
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
    body: selectZone('foreign-zone'),
  })
  expect(denied.status).toBe(400)
  expect(calls.list).toBe(0)
  const selected = await request('/sender', {
    cookie,
    body: selectZone(),
  })
  expect(selected.status).toBe(303)
  expect(await (await request('/setup', { cookie })).text()).toContain(
    'Open Cloudflare deploy'
  )
})

test('a domain that fails during provisioning can be replaced', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { calls } = mockCloudflare({
    zones: [zone, otherZone],
    list: (url, reads) => {
      if (url.pathname === domains(otherZone.id))
        return envelope([sender(true, 'maniflare-mail.example.org')])
      return reads === 1 ? envelope([]) : new Response(null, { status: 403 })
    },
  })
  const { cookie } = await connect()
  expect(
    (await request('/sender', { cookie, body: selectZone() })).status
  ).toBe(303)
  const pending = await (await request('/setup', { cookie })).text()
  const selectionId = getSelectionId(pending)
  const refused = await request('/sender', {
    cookie,
    body: { action: 'check', selectionId },
  })
  expect(refused.status).toBe(403)
  const failure = await refused.text()
  expect(failure).toContain('Choose another domain')
  expect(failure).toContain('Check again')
  expect(failure).toContain('reconnect Cloudflare')
  expect(getSelectionId(failure)).toBe(selectionId)
  expect(
    (
      await request('/sender', {
        cookie,
        body: { action: 'change', selectionId },
      })
    ).headers.get('Location')
  ).toBe('/setup')
  expect(await (await request('/setup', { cookie })).text()).toContain(
    'Choose a sending domain'
  )
  expect(
    (await request('/sender', { cookie, body: selectZone(otherZone.id) }))
      .status
  ).toBe(303)
  expect(await (await request('/setup', { cookie })).text()).toContain(
    'no-reply@maniflare-mail.example.org'
  )
  expect(calls).toMatchObject({ token: 1, create: 1, list: 3 })
})

test.each([zone, otherZone])(
  'a replaced selection cannot complete or clear the current selection for $name',
  async (replacement) => {
    const stub = env.SETUP_SESSIONS.get(env.SETUP_SESSIONS.newUniqueId())
    const { state } = await stub.begin()
    await stub.claim(state)
    await stub.authorize({
      accessToken: 'local-oauth-token',
      expiresAt: Date.now() + 60_000,
    })

    const previous = await stub.select(zone)
    if (!previous) throw new Error('Expected an initial selection')
    await stub.deselect(previous.id)
    const current = await stub.select(replacement)
    if (!current) throw new Error('Expected a replacement selection')
    expect(current.id).not.toBe(previous.id)

    await stub.complete(previous.id)
    await stub.deselect(previous.id)
    expect(await stub.recordCheck(previous.id, 403)).toBe('stale')
    const setup = await stub.current()
    expect(setup).toMatchObject({ stage: 'authorized' })
    expect(setup?.stage === 'authorized' && setup.selection).toEqual(current)
    await stub.complete(current.id)
    expect(await stub.current()).toEqual({
      stage: 'ready',
      zone: replacement,
      expiresAt: expect.any(Number),
    })
    expect(await stub.recordCheck(current.id, 502)).toBe('stale')
    await runDurableObjectAlarm(stub)
    expect(await stub.recordCheck(current.id, 502)).toBe('expired')
  }
)

test('a failed check shows after a reload until a check succeeds', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockCloudflare({
    list: (_, reads) =>
      reads === 2
        ? new Response(null, { status: 403 })
        : envelope(reads === 1 ? [] : [sender(false)]),
  })
  const { cookie } = await connect()
  expect(
    (await request('/sender', { cookie, body: selectZone() })).status
  ).toBe(303)
  const selectionId = getSelectionId(
    await (await request('/setup', { cookie })).text()
  )
  const check = () =>
    request('/sender', { cookie, body: { action: 'check', selectionId } })

  expect((await check()).status).toBe(403)
  const failed = await request('/setup', { cookie })
  expect(failed.status).toBe(403)
  expect(await failed.text()).toContain('reconnect Cloudflare')

  expect((await check()).headers.get('Location')).toBe('/setup')
  const waiting = await request('/setup', { cookie })
  expect(waiting.status).toBe(200)
  expect(await waiting.text()).toContain('Waiting for Email Sending')
})

test('a pending response clears a failure recorded during its check', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const held = pauseResponse()
  const { calls } = mockCloudflare({
    list: (_, reads) => {
      if (reads === 2) return held.response
      if (reads === 3) return new Response(null, { status: 502 })
      return envelope([sender(false)])
    },
  })
  const { cookie } = await connect()
  expect(
    (await request('/sender', { cookie, body: selectZone() })).status
  ).toBe(303)
  const selectionId = getSelectionId(
    await (await request('/setup', { cookie })).text()
  )
  const check = () =>
    request('/sender', { cookie, body: { action: 'check', selectionId } })

  const pending = check()
  await vi.waitFor(() => expect(calls.list).toBe(2))
  expect((await check()).status).toBe(502)
  expect((await request('/setup', { cookie })).status).toBe(502)
  held.respond(envelope([sender(false)]))
  expect((await pending).headers.get('Location')).toBe('/setup')
  const waiting = await request('/setup', { cookie })
  expect(waiting.status).toBe(200)
  expect(await waiting.text()).toContain('Waiting for Email Sending')
})

test.each(['replacement', 'handoff'] as const)(
  'an in-flight failure redirects after %s',
  async (next) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const held = pauseResponse()
    const { calls } = mockCloudflare({
      list: (_, reads) =>
        reads === 2 ? held.response : envelope([sender(false)]),
    })
    const { cookie } = await connect()
    expect(
      (await request('/sender', { cookie, body: selectZone() })).status
    ).toBe(303)
    const selectionId = getSelectionId(
      await (await request('/setup', { cookie })).text()
    )
    const check = request('/sender', {
      cookie,
      body: { action: 'check', selectionId },
    })
    await vi.waitFor(() => expect(calls.list).toBe(2))

    const stub = sessionStub(cookie)
    if (next === 'replacement') {
      await stub.deselect(selectionId)
      expect(await stub.select(otherZone)).toMatchObject({ zone: otherZone })
    } else {
      await stub.complete(selectionId)
    }
    held.respond(new Response(null, { status: 403 }))
    expect((await check).headers.get('Location')).toBe('/setup')
    const setup = await request('/setup', { cookie })
    expect(setup.status).toBe(200)
    expect(await setup.text()).toContain(
      next === 'replacement'
        ? 'maniflare-mail.example.org'
        : 'Open Cloudflare deploy'
    )
  }
)

test('another domain is refused while one is being set up', async () => {
  const { calls } = mockCloudflare({ zones: [zone, otherZone] })
  const { cookie } = await connect()
  expect(
    (await request('/sender', { cookie, body: selectZone() })).status
  ).toBe(303)
  const refused = await request('/sender', {
    cookie,
    body: selectZone(otherZone.id),
  })
  expect(refused.status).toBe(409)
  expect(await refused.text()).toContain('href="/setup"')
  const again = await request('/sender', { cookie, body: selectZone() })
  expect(again.headers.get('Location')).toBe('/setup')
  expect(await (await request('/setup', { cookie })).text()).toContain(domain)
  expect(calls).toMatchObject({ list: 1, create: 1 })
})

test('a stale sender form leaves the current selection pending', async () => {
  const { calls } = mockCloudflare()
  const { cookie } = await connect()
  const selected = await request('/sender', { cookie, body: selectZone() })
  expect(selected.status).toBe(303)
  const pending = await (await request('/setup', { cookie })).text()
  const selectionId = getSelectionId(pending)
  const changed = await request('/sender', {
    cookie,
    body: { action: 'change', selectionId },
  })
  expect(changed.status).toBe(303)
  const reselected = await request('/sender', { cookie, body: selectZone() })
  expect(reselected.status).toBe(303)
  const current = await (await request('/setup', { cookie })).text()
  expect(getSelectionId(current)).not.toBe(selectionId)
  const stale = await request('/sender', {
    cookie,
    body: { action: 'check', selectionId },
  })
  expect(stale.headers.get('Location')).toBe('/setup')
  expect(calls.list).toBe(2)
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
    body: selectZone(),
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
