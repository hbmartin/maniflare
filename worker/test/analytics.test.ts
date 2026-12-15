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

import { PAGE_ROUTE_HEADER } from 'common/util/route-pattern'
import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { recordPageRender, recordSignInRedirect } from '../page-metrics'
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

  it('names requests to routes that are not endpoints without their tokens', async () => {
    await call('/api/no-such-endpoint')
    await call('/api/auth/reset-password/Tok3nV4lue')
    await call('/api/health')
    expect(metrics().map(([, name]) => name)).toEqual([
      '(no route)',
      'auth/reset-password/:param',
      'health',
    ])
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

  // The tests' Worker has no web app, so its page metric is checked directly.
  it('records page renders by route, never by an unrouted path, and drops the route header', () => {
    const page = (path: string, headers: Record<string, string> = {}, status = 200) =>
      runWithContext({ env: env as unknown as Env, waitUntil: () => {} }, () =>
        recordPageRender(
          new Request(`https://maniflare.test${path}`),
          new Response(status === 308 ? null : '<html></html>', { status, headers }),
          performance.now(),
          false
        )
      )
    const rendered = page('/alice/rain', { [PAGE_ROUTE_HEADER]: '/[username]/[contractSlug]' })
    expect(rendered.headers.has(PAGE_ROUTE_HEADER)).toBe(false)
    page('/_next/data/build1/browse.json')
    page('/_next/data/build1/index.json')
    page('/link/S3cr3tClaim', {}, 404)
    page('/link/S3cr3tClaim/', {}, 308)
    runWithContext({ env: env as unknown as Env, waitUntil: () => {} }, () =>
      recordSignInRedirect(Response.redirect('https://maniflare.test/sign-in', 302))
    )
    expect(metrics()).toEqual([
      ['page', '/[username]/[contractSlug]', '200', '', 'document'],
      ['page', '/browse', '200', '', 'data'],
      ['page', '/', '200', '', 'data'],
      ['page', '(no route)', '404', '', 'document'],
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
