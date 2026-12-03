import { describe, expect, it } from 'vitest'

import { signInRedirect } from '../fetch'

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

  it('lets through the sign-in page, and a request with a session cookie', () => {
    expect(signInRedirect(page('/sign-in'))).toBeUndefined()
    for (const name of [
      'maniflare.session_token',
      '__Secure-maniflare.session_token',
    ])
      expect(
        signInRedirect(page('/home', `theme=dark; ${name}=abc.def`))
      ).toBeUndefined()
  })

  it("doesn't take a cookie whose name only ends like the session's", () => {
    expect(
      signInRedirect(page('/home', 'xmaniflare.session_token=abc'))
    ).toBeDefined()
  })
})
