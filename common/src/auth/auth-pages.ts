import { isLocalPath } from 'common/util/safe-url'

// The pages a visitor passes through to sign in, and the `next` that carries
// them back to where they were going. Every way into and out of these pages
// builds its address here: the Worker's page gate, the pages' server-side
// redirects, and the browser (web/lib/auth/client.ts).

export const SIGN_IN_PATH = '/sign-in'
export const ONBOARDING_PATH = '/onboarding'

/** Whether `path` (a path, with or without a query) is a step of signing in. */
export function isAuthPage(path: string) {
  const pathname = normalizedPathname(path)
  return pathname === SIGN_IN_PATH || pathname === ONBOARDING_PATH
}

function normalizedPathname(path: string) {
  try {
    return new URL(path, 'https://maniflare.invalid').pathname.replace(
      /\/+$/,
      ''
    )
  } catch {
    return undefined
  }
}

/** Where to go once signed in: a path on this site, or home. */
export function safeNext(next: unknown) {
  return isLocalPath(next) && !isAuthPage(next) ? next : '/'
}

/** The sign-in page, to come back to `next` once signed in. */
export const signInPath = (next?: unknown) => withNext(SIGN_IN_PATH, next)

/** The sign-in redirect for a protected page requested without a cookie. */
export function signInPathForPage(
  url: Pick<URL, 'pathname' | 'search' | 'searchParams'>
) {
  if (normalizedPathname(url.pathname) === ONBOARDING_PATH) {
    const destinations = url.searchParams.getAll('next')
    return signInPath(destinations.length === 1 ? destinations[0] : undefined)
  }
  return signInPath(url.pathname + url.search)
}

/** Onboarding, to go on to `next` once the invitee has a username. */
export const onboardingPath = (next?: unknown) =>
  withNext(ONBOARDING_PATH, next)

// Home is where a visitor goes anyway, so it isn't spelled out.
const withNext = (page: string, next: unknown) => {
  const back = safeNext(next)
  return back === '/' ? page : `${page}?next=${encodeURIComponent(back)}`
}
