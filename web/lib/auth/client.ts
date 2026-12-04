import { createAuthClient } from 'better-auth/react'
import { emailOTPClient } from 'better-auth/client/plugins'


// Sign-in is by a one-time code sent to an invited email address
// (better-auth emailOTP, served by the API at /api/auth). The session is a
// cookie the browser sends to /api by itself, so nothing here holds a token.

let client: ReturnType<typeof makeClient> | undefined
const makeClient = () =>
  createAuthClient({
    baseURL: window.location.origin,
    basePath: '/api/auth',
    plugins: [emailOTPClient()],
  })
// Made on first use, in the browser: the page's origin is the API's.
const authClient = () => (client ??= makeClient())

/** Sends a sign-in code to `email`, if it has an Invitation or an account. */
export async function sendSignInCode(email: string) {
  const { error } = await authClient().emailOtp.sendVerificationOtp({
    email,
    type: 'sign-in',
  })
  if (error) throw new Error(error.message ?? 'Could not send a code')
}

/** Signs in with the code sent to `email`, setting the session cookie. */
export async function signInWithCode(email: string, otp: string) {
  const { error } = await authClient().signIn.emailOtp({ email, otp })
  if (error) throw new Error(error.message ?? 'That code did not work')
}

/** The sign-in page, coming back to `next` (this page by default). */
export function signInUrl(next?: string) {
  const back =
    next ??
    (typeof window === 'undefined'
      ? undefined
      : window.location.pathname + window.location.search)
  return back && back !== '/' && !back.startsWith('/sign-in')
    ? `/sign-in?next=${encodeURIComponent(back)}`
    : '/sign-in'
}

/** Goes to the sign-in page, to come back here once signed in. */
export function goToSignIn(next?: string) {
  window.location.href = signInUrl(next)
}

/** Ends the session, forgets the cached User, and goes to sign-in. */
export async function signOut() {
  await endSession()
  window.location.href = '/sign-in'
}

/**
 * For a session the API no longer accepts (revoked, its User deactivated,
 * the auth secret rotated): ends it and goes to sign-in, to come back here.
 * The Worker lets a page through on the session cookie alone, so the cookie
 * has to go, or pages would keep sending the visitor round in a loop.
 */
export async function leaveDeadSession() {
  await endSession()
  window.location.href = signInUrl()
}

// better-auth's sign-out clears the session cookie even when the session is
// no longer valid.
async function endSession() {
  await authClient()
    .signOut()
    .catch((e: unknown) => console.error('Sign-out failed', e))
  try {
    window.localStorage.clear()
  } catch {
    // Storage blocked: nothing cached to forget.
  }
}
