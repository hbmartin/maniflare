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
