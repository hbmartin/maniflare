import { env } from 'cloudflare:test'
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from 'vitest'

import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { recordPageRender, recordSignInRedirect, type RoutesManifest } from '../page-metrics'
import { apiCall, call, captureLogs, json, member, operatorMember, type Member } from './helpers'

// Analytics through the Worker (ADR 0007): what each API request and
// realtime connection records in Workers Analytics Engine, and Admin →
// Analytics, which has no Analytics SQL binding here, as in local
// development.

beforeAll(captureLogs)

describe('analytics', () => {
  let operator: Member
  let alice: Member
  let writeDataPoint: MockInstance<AnalyticsEngineDataset['writeDataPoint']>

  beforeAll(async () => {
    operator = await operatorMember()
    alice = await member('alice')
  })
  beforeEach(() => {
    writeDataPoint = vi.spyOn(env.METRICS, 'writeDataPoint')
  })
  afterEach(() => {
    writeDataPoint.mockRestore()
  })

  /** The metrics written so far, as their kind, name, outcome, User and source. */
  const metrics = () =>
    writeDataPoint.mock.calls.map(([point]) => point?.blobs?.slice(0, 5) as string[])

  it('records each API request: its endpoint, status, User and caller', async () => {
    await json(await apiCall(alice, 'me'))
    await json(await apiCall(null, 'me'), 401)
    expect(metrics()).toEqual([
      ['api', 'me', '200', alice.id, 'browser'],
      ['api', 'me', '401', '', 'browser'],
    ])
    const [point] = writeDataPoint.mock.calls[0]
    expect(point?.indexes).toEqual(['api:me'])
    expect(point?.doubles?.[3]).toBe(200)
  })

  it("names requests to routes that are not endpoints by their routes' templates", async () => {
    await call('/api/no-such-endpoint')
    await call('/api/auth/reset-password/Tok3nV4lue')
    await call('/api/auth/get-session')
    // Word-like text that is no sign-in route keeps none of its words.
    await call('/api/auth/alice-private-words')
    await call('/api/auth/sign-in/alice')
    await call('/api/health')
    expect(metrics().map(([, name]) => name)).toEqual([
      '(no route)',
      'auth/reset-password/:token',
      'auth/get-session',
      'auth/(unknown)',
      'auth/(unknown)',
      'health',
    ])
  })

  it('records a write refused for coming from another site', async () => {
    await json(
      await call('/api/me', { method: 'POST', headers: { origin: 'https://elsewhere.test' } }),
      403
    )
    expect(metrics()).toEqual([['api', '(cross-origin)', '403', '', 'browser']])
  })

  it('stores only the sharing type for Manalink copy events from older clients', async () => {
    const writeEvent = vi.spyOn(env.ANALYTICS, 'writeDataPoint')
    try {
      await json(
        await apiCall(alice, 'track-events', {
          events: [
            {
              name: 'copy manalink',
              contractId: 'test-placeholder',
              properties: { url: 'https://maniflare.test/link/test-placeholder', extra: 'fixture' },
            },
            { name: 'copy market link', properties: { url: 'https://maniflare.test/alice/rain' } },
          ],
        })
      )
      expect(writeEvent.mock.calls.map(([point]) => point?.blobs)).toEqual([
        ['copy manalink', alice.id, '', JSON.stringify({ type: 'copy sharing link' })],
        [
          'copy market link',
          alice.id,
          '',
          JSON.stringify({ url: 'https://maniflare.test/alice/rain' }),
        ],
      ])
    } finally {
      writeEvent.mockRestore()
    }
  })

  it('records a realtime connection and its User', async () => {
    const response = await call('/ws', {
      cookie: alice.cookie,
      headers: { upgrade: 'websocket' },
    })
    response.webSocket?.accept()
    response.webSocket?.close()
    expect(metrics()).toContainEqual(['realtime', 'connect', 'accepted', alice.id, ''])
  })

  it('counts a websocket refused before it reaches the Realtime object', async () => {
    const signedOut = await call('/ws', { headers: { upgrade: 'websocket' } })
    expect(signedOut.status).toBe(401)
    const elsewhere = await call('/ws', {
      cookie: alice.cookie,
      headers: { upgrade: 'websocket', origin: 'https://elsewhere.test' },
    })
    expect(elsewhere.status).toBe(403)
    // The last test's socket may close meanwhile.
    expect(metrics().filter(([, name]) => name === 'connect')).toEqual([
      ['realtime', 'connect', 'refused', '', ''],
      ['realtime', 'connect', 'refused', '', ''],
    ])
  })

  it('attributes a Worker refusal to the member identified before deactivation was checked', async () => {
    const inactive = await member('inactive')
    await env.DB.prepare('update users set deactivated_time = ? where id = ?')
      .bind(Date.now(), inactive.id)
      .run()
    const response = await call('/ws', {
      cookie: inactive.cookie,
      headers: { upgrade: 'websocket' },
    })
    expect(response.status).toBe(403)
    expect(metrics().filter(([, name]) => name === 'connect')).toEqual([
      ['realtime', 'connect', 'refused', inactive.id, ''],
    ])
  })

  // The tests' Worker has no web app, so its page metric is checked directly,
  // with routes as web/.next/routes-manifest.json lists them.
  const routes: RoutesManifest = {
    staticRoutes: [
      { page: '/', regex: '^/(?:/)?$' },
      { page: '/browse', regex: '^/browse(?:/)?$' },
    ],
    dynamicRoutes: [
      { page: '/link/[slug]', regex: '^/link/([^/]+?)(?:/)?$' },
      { page: '/topic/[topicSlug]', regex: '^/topic/([^/]+?)(?:/)?$' },
      { page: '/[username]', regex: '^/([^/]+?)(?:/)?$' },
      { page: '/[username]/[contractSlug]', regex: '^/([^/]+?)/([^/]+?)(?:/)?$' },
    ],
  }

  it('records page renders by their routes, never by an unrouted path', () => {
    const page = (path: string, status = 200) =>
      runWithContext({ env: env as unknown as Env, waitUntil: () => {} }, () =>
        recordPageRender(
          new Request(`https://maniflare.test${path}`),
          status === 308
            ? Response.redirect('https://maniflare.test/browse', status)
            : new Response('<html></html>', { status }),
          performance.now(),
          false,
          routes
        )
      )
    page('/alice/rain')
    page('/topic/topic')
    page('/_next/data/build1/topic/topic.json')
    page('/_next/data/build1/browse.json')
    page('/_next/data/build1/index.json')
    page('/link/S3cr3tClaim', 404)
    page('/link/S3cr3tClaim/', 308)
    page('/no/such/S3cr3t', 404)
    page('/no/such/placeholder')
    page('/search', 308)
    page('/browse/for-you', 308)
    page('/group/rain', 308)
    page('/no/such/S3cr3t/', 308)
    runWithContext({ env: env as unknown as Env, waitUntil: () => {} }, () =>
      recordSignInRedirect(Response.redirect('https://maniflare.test/sign-in', 302))
    )
    expect(metrics()).toEqual([
      ['page', '/[username]/[contractSlug]', '200', '', 'document'],
      ['page', '/topic/[topicSlug]', '200', '', 'document'],
      ['page', '/topic/[topicSlug]', '200', '', 'data'],
      ['page', '/browse', '200', '', 'data'],
      ['page', '/', '200', '', 'data'],
      ['page', '/link/[slug]', '404', '', 'document'],
      ['page', '(redirect)', '308', '', 'document'],
      ['page', '(no route)', '404', '', 'document'],
      ['page', '(no route)', '200', '', 'document'],
      ['page', '(redirect)', '308', '', 'document'],
      ['page', '(redirect)', '308', '', 'document'],
      ['page', '(redirect)', '308', '', 'document'],
      ['page', '(redirect)', '308', '', 'document'],
      ['page', '(sign-in redirect)', '302', '', 'document'],
    ])
  })

  it('tells an Admin that analytics are read only where the binding is', async () => {
    await json(await apiCall(alice, 'admin-analytics', { period: 'week' }), 403)
    expect(await json(await apiCall(operator, 'admin-analytics', { period: 'week' }))).toEqual({
      available: false,
      reason: 'unbound',
    })
  })
})
