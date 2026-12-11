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

/** A personal API key, without its secret, which is shown only when made. */
export type ApiKeySummary = {
  id: string
  name: string | null
  start: string | null
  createdAt: string
  lastRequest: string | null
}

/** The signed-in User's API keys. */
export async function listApiKeys() {
  const { data, error } = await authClient().$fetch<{
    apiKeys: ApiKeySummary[]
  }>('/api-key/list', { method: 'GET' })
  if (error) throw new Error(error.message ?? 'Could not list your API keys')
  return data.apiKeys
}

/** Makes an API key named `name`; its secret is returned this once. */
export async function createApiKey(name: string) {
  const { data, error } = await authClient().$fetch<
    ApiKeySummary & { key: string }
  >('/api-key/create', { method: 'POST', body: { name } })
  if (error) throw new Error(error.message ?? 'Could not make an API key')
  return data
}

/** Deletes one of the signed-in User's API keys. */
export async function deleteApiKey(keyId: string) {
  const { error } = await authClient().$fetch('/api-key/delete', {
    method: 'POST',
    body: { keyId },
  })
  if (error) throw new Error(error.message ?? 'Could not delete the API key')
}

/**
 * Sends a sign-in code to `email`, if it has an Invitation or an account.
 * The email's sign-in link goes on to `next` once it has signed in.
 */
export async function sendSignInCode(email: string, next = '/') {
  const { error } = await authClient().emailOtp.sendVerificationOtp({
    email,
    type: 'sign-in',
    fetchOptions: next !== '/' ? { query: { next } } : undefined,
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
