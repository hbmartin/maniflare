import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import { inProcessApi } from 'common/api/in-process'
import { pathWithPrefix } from 'common/api/utils'
import type { Env } from 'shared/runtime/env'
import { createFetchHandler, signInRedirect } from '../fetch'
import { captureLogs, operatorMember, ORIGIN } from './helpers'

// The Worker sends a page request without a session cookie to sign-in.

const page = (path: string, cookie?: string) =>
  new Request(`https://maniflare.test${path}`, {
    headers: cookie ? { cookie } : {},
  })

describe('the page gate', () => {
  it('sends a visitor without a session to sign-in, to come back', () => {
    const response = signInRedirect(page('/alice/will-it-rain?tab=bets'))
    expect(response?.status).toBe(302)
    expect(response?.headers.get('location')).toBe(
      'https://maniflare.test/sign-in?next=%2Falice%2Fwill-it-rain%3Ftab%3Dbets'
    )
    expect(signInRedirect(page('/'))?.headers.get('location')).toBe(
      'https://maniflare.test/sign-in'
    )
  })

  it('preserves a saved onboarding destination when there is no cookie', () => {
    const next = '/alice/will-it-rain?tab=bets'
    const path = `/onboarding?next=${encodeURIComponent(next)}`
    expect(signInRedirect(page(path))?.headers.get('location')).toBe(
      `https://maniflare.test/sign-in?next=${encodeURIComponent(next)}`
    )
    expect(signInRedirect(page(path, 'maniflare.session_token=abc.def'))).toBe(undefined)
  })

  it('rejects ambiguous and invalid onboarding destinations', () => {
    for (const path of [
      '/onboarding?next=%2Fhome&next=%2Foperator',
      '/onboarding?next=%2Fsign-in',
      '/onboarding?next=https%3A%2F%2Fother.test',
    ]) {
      expect(signInRedirect(page(path))?.headers.get('location')).toBe(
        'https://maniflare.test/sign-in'
      )
    }
  })

  it('lets through the sign-in page, and a request with a session cookie', () => {
    expect(signInRedirect(page('/sign-in'))).toBeUndefined()
    for (const name of ['maniflare.session_token', '__Secure-maniflare.session_token'])
      expect(signInRedirect(page('/home', `theme=dark; ${name}=abc.def`))).toBeUndefined()
  })

  it("doesn't take a cookie whose name only ends like the session's", () => {
    expect(signInRedirect(page('/home', 'xmaniflare.session_token=abc'))).toBeDefined()
  })
})

// A page rendered on the server calls the API in-process, addressed as under
// `next dev` (web/lib/api/server-api.ts). Over HTTPS the browser's session
// cookie is __Secure-maniflare.session_token, which better-auth reads only
// when the API sees the page's https origin.
describe('a page calling the API in-process', () => {
  beforeAll(captureLogs)

  it('is the signed-in User over HTTPS', async () => {
    const { cookie } = await operatorMember()
    expect(cookie).toContain('__Secure-maniflare.session_token=')
    const handler = createFetchHandler(async () => ({
      app: {
        fetch: async (page: Request) => {
          const response = await inProcessApi()!(
            new Request(`http://localhost:8787/api/${pathWithPrefix('me')}`, {
              headers: { cookie: page.headers.get('cookie') ?? '' },
            })
          )
          return new Response(String(response.status))
        },
      },
      routes: { staticRoutes: [], dynamicRoutes: [] },
    }))
    const ctx = createExecutionContext()
    const response = await handler(
      new Request(`${ORIGIN}/me`, { headers: { cookie } }),
      env as unknown as Env,
      ctx
    )
    await waitOnExecutionContext(ctx)
    expect(await response.text()).toBe('200')
  })
})

// Under OpenNext, Next's own 404 is bare text: no html, title or lang. The
// Worker serves the app's 404 page in its place, still with status 404.
describe('a page that is not found', () => {
  const cookie = 'maniflare.session_token=abc.def'
  const handler = createFetchHandler(async () => ({
    app: {
      fetch: async (page: Request) =>
        new URL(page.url).pathname === '/404'
          ? new Response('<html lang="en"><title>Page not found</title></html>', {
              status: 404,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            })
          : new Response('This page could not be found', {
              status: 404,
              headers: { 'referrer-policy': 'strict-origin', 'content-length': '28' },
            }),
    },
    routes: { staticRoutes: [], dynamicRoutes: [] },
  }))
  const get = async (path: string, accept: string) => {
    const ctx = createExecutionContext()
    const response = await handler(
      new Request(`${ORIGIN}${path}`, { headers: { cookie, accept } }),
      env as unknown as Env,
      ctx
    )
    await waitOnExecutionContext(ctx)
    return response
  }

  it("gets the app's 404 page, with status 404", async () => {
    const response = await get('/alice/no-such-market', 'text/html,application/xhtml+xml')
    expect(response.status).toBe(404)
    expect(await response.text()).toContain('<title>Page not found</title>')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    // The route's own headers stay; those about the old body go.
    expect(response.headers.get('referrer-policy')).toBe('strict-origin')
    expect(response.headers.get('content-length')).toBeNull()
  })

  it('leaves data and asset requests alone', async () => {
    expect(await (await get('/_next/data/b/alice.json', 'text/html')).text()).toBe(
      'This page could not be found'
    )
    expect(await (await get('/missing.png', 'image/avif,image/*')).text()).toBe(
      'This page could not be found'
    )
  })
})
