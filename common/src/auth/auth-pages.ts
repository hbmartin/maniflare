import { isLocalPath } from 'common/util/safe-url'

// The pages a visitor passes through to sign in, and the `next` that carries
// them back to where they were going. Every way into and out of these pages
// builds its address here: the Worker's page gate, the pages' server-side
// redirects, and the browser (web/lib/auth/client.ts).

export const SIGN_IN_PATH = '/sign-in'
const ONBOARDING_PATH = '/onboarding'

/** Whether `path` (a path, with or without a query) is a step of signing in. */
export function isAuthPage(path: string) {
  const pathname = normalizedPathname(path)
  return pathname === SIGN_IN_PATH || pathname === ONBOARDING_PATH
}

const MANA_LINK_PREFIX = '/link/'

// The page a new Member sees once, after onboarding (decision Q29). It isn't
// a step of signing in: it needs a Member, and is in the app like any page.
const WELCOME_PATH = '/welcome'

/**
 * Whether no analytics may see `path`: the steps of signing in, which a
 * sign-in link reaches with its credentials in the fragment, a Mana Link,
 * whose slug redeems it, and the welcome page, whose `next` can carry that
 * Mana Link on to it. Takes an address or a route pattern (/link/[slug]).
 * Such a page renders only as its own document, where no tracker loads
 * (withServerApi in web, and PageAnalytics).
 */
export function isUntrackedPage(path: string) {
  const pathname = normalizedPathname(path)
  return (
    pathname === SIGN_IN_PATH ||
    pathname === ONBOARDING_PATH ||
    pathname === WELCOME_PATH ||
    !!pathname?.startsWith(MANA_LINK_PREFIX)
  )
}

function normalizedPathname(path: string) {
  try {
    return new URL(path, 'https://maniflare.invalid').pathname.replace(/\/+$/, '')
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
export function signInPathForPage(url: Pick<URL, 'pathname' | 'search' | 'searchParams'>) {
  if (normalizedPathname(url.pathname) === ONBOARDING_PATH) {
    const destinations = url.searchParams.getAll('next')
    return signInPath(destinations.length === 1 ? destinations[0] : undefined)
  }
  return signInPath(url.pathname + url.search)
}

/** Onboarding, to go on to `next` once the invitee has a username. */
export const onboardingPath = (next?: unknown) => withNext(ONBOARDING_PATH, next)

/** The welcome page, to go on to `next` once the new Member has read it. */
export const welcomePath = (next?: unknown) => withNext(WELCOME_PATH, afterWelcome(next))

/** Whether `path` is the welcome page, which shows without the navigation. */
export const isWelcomePage = (path: string) => normalizedPathname(path) === WELCOME_PATH

/** Where the welcome page goes on to: `next`, but never itself again. */
export function afterWelcome(next: unknown) {
  const back = safeNext(next)
  return isWelcomePage(back) ? '/' : back
}

// Home is where a visitor goes anyway, so it isn't spelled out.
const withNext = (page: string, next: unknown) => {
  const back = safeNext(next)
  return back === '/' ? page : `${page}?next=${encodeURIComponent(back)}`
}
