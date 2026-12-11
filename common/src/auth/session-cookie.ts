import { SIGN_IN_PATH } from 'common/auth/auth-pages'

// The session cookie's names: better-auth's `session_token` under the
// `maniflare` prefix (backend/shared/src/auth/options.ts), and with the
// `__Secure-` prefix it adds over HTTPS. Only whether one is present is
// checked here; the API decides whether it is valid.
export const SESSION_COOKIE_NAMES = [
  'maniflare.session_token',
  '__Secure-maniflare.session_token',
]

export const hasSessionCookie = (has: (name: string) => boolean) =>
  SESSION_COOKIE_NAMES.some(has)

/** Pages anyone may open: signing in. */
export const PUBLIC_PAGE_PATHS = [SIGN_IN_PATH]

/** Whether a Cookie header carries a session cookie. */
export const cookieHeaderHasSession = (header: string | null | undefined) =>
  hasSessionCookie((name) =>
    (header ?? '').split(/;\s*/).some((pair) => pair.startsWith(`${name}=`))
  )
