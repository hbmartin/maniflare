import { isLocalPath } from 'common/util/safe-url'

// The pages a visitor passes through to sign in, and the `next` that carries
// them back to where they were going. Every way into and out of these pages
// builds its address here: the Worker's page gate, the pages' server-side
// redirects, and the browser (web/lib/auth/client.ts).

export const SIGN_IN_PATH = '/sign-in'
export const ONBOARDING_PATH = '/onboarding'

/** Whether `path` (a path, with or without a query) is a step of signing in. */
export const isAuthPage = (path: string) =>
  path.startsWith(SIGN_IN_PATH) || path.startsWith(ONBOARDING_PATH)

/** Where to go once signed in: a path on this site, or home. */
export function safeNext(next: unknown) {
  return isLocalPath(next) && !isAuthPage(next) ? next : '/'
}

/** The sign-in page, to come back to `next` once signed in. */
export const signInPath = (next?: unknown) => withNext(SIGN_IN_PATH, next)

/** Onboarding, to go on to `next` once the invitee has a username. */
export const onboardingPath = (next?: unknown) =>
  withNext(ONBOARDING_PATH, next)

// Home is where a visitor goes anyway, so it isn't spelled out.
const withNext = (page: string, next: unknown) => {
  const back = safeNext(next)
  return back === '/' ? page : `${page}?next=${encodeURIComponent(back)}`
}
