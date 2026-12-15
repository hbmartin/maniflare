import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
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

import type { AnalyticsReport } from 'common/api/admin-types'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { createFetchHandler } from '../fetch'
import { recordPageRender, recordSignInRedirect, type RoutesManifest } from '../page-metrics'
import {
  ORIGIN,
  apiCall,
  call,
  captureLogs,
  json,
  member,
  operatorMember,
  type Member,
} from './helpers'

// Analytics through the Worker (ADR 0007): what each API request and
// realtime connection records in Workers Analytics Engine, and Admin →
// Analytics, with the local config or a stand-in for the deployed binding.

const handle = createFetchHandler()

async function requestReport(
  who: Member,
  query: (request: AnalyticsSQLQuery) => Promise<AnalyticsSQLResult>,
  options: { userId?: string; disabled?: boolean } = {}
) {
  const params = new URLSearchParams({ period: 'week' })
  if (options.userId) params.set('userId', options.userId)
  const ctx = createExecutionContext()
  const response = await handle(
    new Request(ORIGIN + '/api/admin-analytics?' + params, { headers: { cookie: who.cookie } }),
    {
      ...(env as unknown as Env),
      ANALYTICS_SQL: { query } as Env['ANALYTICS_SQL'],
      ANALYTICS_SQL_DISABLED: options.disabled ? 'true' : undefined,
      ANALYTICS_EVENTS_DATASET: 'fixture_events',
      ANALYTICS_METRICS_DATASET: 'fixture_metrics',
    },
    ctx
  )
  await waitOnExecutionContext(ctx)
  return response
}

const queryRows = (data: Record<string, unknown>[] = []): AnalyticsSQLResult => ({
  data,
  rows: data.length,
  statistics: { elapsed_ms: 0, rows_read: data.length, bytes_read: 0 },
})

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

  it('keeps SQL disabled in the local Worker', async () => {
    await json(await apiCall(alice, 'admin-analytics', { period: 'week' }), 403)
    expect(await json(await apiCall(operator, 'admin-analytics', { period: 'week' }))).toEqual({
      available: false,
      reason: 'unbound',
    })
  })

  it('checks the Admin role and local override before calling SQL', async () => {
    const query = vi.fn(async () => queryRows())
    await json(await requestReport(alice, query), 403)
    await json(await requestReport(alice, query, { disabled: true }), 403)
    expect(await json(await requestReport(operator, query, { disabled: true }))).toEqual({
      available: false,
      reason: 'unbound',
    })
    expect(query).not.toHaveBeenCalled()
  })

  it('serves global and member reports through the configured binding', async () => {
    const query = vi.fn(async ({ query, params }: AnalyticsSQLQuery) => {
      if (query.includes('ORDER BY count DESC')) {
        const filtered = params && 'user' in params
        return queryRows([
          { name: 'view home', count: filtered ? '2' : '5', members: filtered ? 1 : 2 },
        ])
      }
      if (query.includes("blob1 = 'page'") && query.includes('AS requests')) {
        return queryRows([
          { name: '/home', requests: '5', clientErrors: 0, serverErrors: '1', p50Ms: 6, p95Ms: 14 },
        ])
      }
      return queryRows()
    })

    const globalReport = await json<AnalyticsReport>(await requestReport(operator, query))
    expect(globalReport).toMatchObject({
      available: true,
      period: 'week',
      events: [{ name: 'view home', count: 5, members: 2 }],
      pages: [{ name: '/home', requests: 5, serverErrors: 1, p95Ms: 14 }],
    })
    const globalQueries = query.mock.calls.map(([{ query, params }]) => {
      expect(params).toEqual({})
      return query
    })
    expect(
      globalQueries.some((sql) => sql.includes('events.analyticsEngine."fixture_events"'))
    ).toBe(true)
    expect(
      globalQueries.some((sql) => sql.includes('events.analyticsEngine."fixture_metrics"'))
    ).toBe(true)
    expect(globalQueries.join('\n')).not.toMatch(/maniflare_(events|metrics)/)

    query.mockClear()
    const memberReport = await json<AnalyticsReport>(
      await requestReport(operator, query, { userId: alice.id })
    )
    expect(memberReport).toMatchObject({
      available: true,
      period: 'week',
      events: [{ name: 'view home', count: 2, members: 1 }],
      pages: [],
      jobs: [],
      emails: [],
    })
    const memberQueries = query.mock.calls.map(([{ query, params }]) => {
      expect(params).toEqual(query.includes('$user') ? { user: alice.id } : {})
      expect(query).not.toContain(alice.id)
      return query
    })
    expect(
      memberQueries.some((sql) => sql.includes('blob2 = $user') && sql.includes('"fixture_events"'))
    ).toBe(true)
    expect(
      memberQueries.some(
        (sql) => sql.includes('blob4 = $user') && sql.includes('"fixture_metrics"')
      )
    ).toBe(true)
  })

  it('returns an unavailable report when a deployed query fails', async () => {
    const query = vi
      .fn(async () => queryRows())
      .mockRejectedValueOnce(new Error('SQL is unavailable'))
    expect(await json(await requestReport(operator, query))).toEqual({
      available: false,
      reason: 'failed',
      message: 'SQL is unavailable',
    })
    expect(query).toHaveBeenCalled()
  })
})
