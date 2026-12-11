import { NextResponse, type NextRequest } from 'next/server'

import { signInPath } from 'common/auth/auth-pages'
import { hasSessionCookie, PUBLIC_PAGE_PATHS } from 'common/auth/session-cookie'

// Members only: a page request without a session cookie goes to sign-in, to
// come back once signed in. Only whether the cookie is there is checked: the
// API decides whether the session is valid, and a page rendered with an
// expired one is sent to sign-in by its getServerSideProps (withServerApi).
// /api, /ws and /media never reach here: the Worker routes them to the API.

export function proxy(req: NextRequest) {
  const url = req.nextUrl

  // Strip the legacy play parameter from old links
  if (url.searchParams.has('play')) {
    url.searchParams.delete('play')
    return NextResponse.redirect(url, 308)
  }

  if (PUBLIC_PAGE_PATHS.includes(url.pathname)) return NextResponse.next()
  if (hasSessionCookie((name) => req.cookies.has(name)))
    return NextResponse.next()

  return NextResponse.redirect(
    new URL(signInPath(url.pathname + url.search), req.url)
  )
}

export const config = {
  // Pages only: not Next's assets, nor files in public/.
  matcher: ['/((?!_next/|api/|ws$|media/|.*\\.[a-zA-Z0-9]+$).*)'],
}
