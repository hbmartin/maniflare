import { createAuthClient } from 'better-auth/react'
import { emailOTPClient } from 'better-auth/client/plugins'

import {
  AUTOMATIC_SIGN_IN_HEADER,
  SIGN_IN_CONFIRMATION_REQUIRED,
  SIGN_IN_REQUEST_HEADER,
} from 'common/auth/sign-in-link'
import { forgetSignInRequest, rememberSignInRequest } from './sign-in-request'
import { CACHED_USER_KEY } from './signed-in-user'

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
  const requestId = rememberSignInRequest(email)
  try {
    const { error } = await authClient().emailOtp.sendVerificationOtp({
      email,
      type: 'sign-in',
      fetchOptions: {
        query: next !== '/' ? { next } : undefined,
        headers: requestId
          ? { [SIGN_IN_REQUEST_HEADER]: requestId }
          : undefined,
      },
    })
    if (error) throw new Error(error.message ?? 'Could not send a code')
  } catch (error) {
    if (requestId) forgetSignInRequest(requestId)
    throw error
  }
}

export class SignInConfirmationRequired extends Error {}

/** Signs in with the code sent to `email`, setting the session cookie. */
export async function signInWithCode(
  email: string,
  otp: string,
  automatic = false
) {
  const { error } = await authClient().signIn.emailOtp({
    email,
    otp,
    fetchOptions: automatic
      ? { headers: { [AUTOMATIC_SIGN_IN_HEADER]: '1' } }
      : undefined,
  })
  if (error && 'code' in error && error.code === SIGN_IN_CONFIRMATION_REQUIRED)
    throw new SignInConfirmationRequired(error.message)
  if (error) throw new Error(error.message ?? 'That code did not work')
  try {
    // The destination may hydrate before fetching the new session's profile.
    window.localStorage.removeItem(CACHED_USER_KEY)
  } catch {}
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
