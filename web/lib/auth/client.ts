import { createAuthClient } from 'better-auth/react'
import {
  EMAIL_OTP_ERROR_CODES,
  emailOTPClient,
} from 'better-auth/client/plugins'

import { APIError, isOnboardingError } from 'common/api/utils'
import {
  afterWelcome,
  onboardingPath,
  safeNext,
  SIGN_IN_PATH,
  signInPath,
  welcomePath,
} from 'common/auth/auth-pages'
import {
  AUTOMATIC_SIGN_IN_HEADER,
  INVITATION_LINK_REJECTED,
  INVITATION_SIGN_IN_PATH,
  SIGN_IN_ACCOUNT_DEACTIVATED,
  SIGN_IN_CONFIRMATION_REQUIRED,
  SIGN_IN_INVITATION_REQUIRED,
  SIGN_IN_REQUEST_HEADER,
} from 'common/auth/sign-in-link'
import { api } from 'web/lib/api/api'
import { clearPersistentLocalState } from 'web/lib/util/persistent-local'
import { forgetSignInRequest, rememberSignInRequest } from './sign-in-request'
import { CACHED_USER_KEY } from './signed-in-user'
import { markSigningOut } from './signing-out'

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

/** Account policy refused redemption after verification consumed the code. */
export class SignInAccountDenied extends Error {}

/** The code itself won't sign in: wrong, expired, used, or tried too often. */
export class SignInCodeRejected extends Error {}

export class InvitationLinkRejected extends Error {}

const REJECTED_CODE_ERRORS: string[] = [
  EMAIL_OTP_ERROR_CODES.INVALID_OTP.code,
  EMAIL_OTP_ERROR_CODES.OTP_EXPIRED.code,
  EMAIL_OTP_ERROR_CODES.TOO_MANY_ATTEMPTS.code,
]

type LinkSession =
  | { kind: 'same-account'; userId: string }
  | { kind: 'none' | 'other-account' | 'unknown' }

/**
 * Reads the current browser session before acting on a sign-in link. The
 * server checks the session again during an automatic redemption.
 */
export async function sessionForLink(email: string): Promise<LinkSession> {
  try {
    const { data, error } = await authClient().getSession({
      query: { disableCookieCache: true, disableRefresh: true },
      fetchOptions: {
        cache: 'no-store',
        jsonParser: JSON.parse,
        timeout: 5000,
      },
    })
    if (error) return { kind: 'unknown' }
    if (data === null) return { kind: 'none' }
    const user = data?.user
    if (typeof user?.email !== 'string' || typeof user.id !== 'string')
      return { kind: 'unknown' }
    return user.email.trim().toLowerCase() === email.trim().toLowerCase()
      ? { kind: 'same-account', userId: user.id }
      : { kind: 'other-account' }
  } catch {
    return { kind: 'unknown' }
  }
}

/** Signs in with the code sent to the email, setting the session cookie. */
export async function signInWithCode(
  email: string,
  otp: string,
  automatic = false
) {
  const { error } = await authClient().signIn.emailOtp({
    email,
    otp,
    fetchOptions: linkFetchOptions(automatic),
  })
  if (error) throw signInError(error, 'That code did not work')
  // The destination may hydrate before fetching the new session's profile.
  forgetCachedUser()
}

export async function signInWithInvitation(
  email: string,
  token: string,
  automatic: boolean
) {
  const { error } = await authClient().$fetch(INVITATION_SIGN_IN_PATH, {
    method: 'POST',
    body: { email, token },
    ...linkFetchOptions(automatic),
  })
  if (error) throw signInError(error, 'That invitation link did not work')
  forgetCachedUser()
}

const linkFetchOptions = (automatic: boolean) =>
  automatic ? { headers: { [AUTOMATIC_SIGN_IN_HEADER]: '1' } } : undefined

function signInError(
  error: { status: number; code?: unknown; message?: unknown },
  fallback: string
) {
  const { code } = error
  const message =
    typeof error.message === 'string' && error.message.trim()
      ? error.message
      : error.status >= 500
      ? 'Sign-in is temporarily unavailable. Please try again.'
      : fallback
  if (code === SIGN_IN_CONFIRMATION_REQUIRED)
    return new SignInConfirmationRequired(message)
  if (code === INVITATION_LINK_REJECTED)
    return new InvitationLinkRejected(message)
  if (
    code === SIGN_IN_INVITATION_REQUIRED ||
    code === SIGN_IN_ACCOUNT_DEACTIVATED
  )
    return new SignInAccountDenied(message)
  if (typeof code === 'string' && REJECTED_CODE_ERRORS.includes(code))
    return new SignInCodeRejected(message)
  return new Error(message)
}

/** Drops the profile cached for whoever was signed in in this browser last. */
export function forgetCachedUser() {
  try {
    window.localStorage.removeItem(CACHED_USER_KEY)
  } catch {
    // Storage blocked: nothing cached to forget.
  }
}

// Going into and out of signing in. Each step replaces the page it leaves in
// the tab's history: the sign-in and onboarding pages are never left behind
// to go back to, and neither is a page that only sent its visitor to them.
// Back from the page a visitor signed in to goes where they were before.
const go = (path: string) => window.location.replace(path)

const here = () => window.location.pathname + window.location.search

/** Goes to sign-in, to come back to `next` (this page by default). */
export function goToSignIn(next = here()) {
  go(signInPath(next))
}

/** Sends an invitee to pick a username, then on to `next` (this page). */
export function goToOnboarding(next = here()) {
  go(onboardingPath(next))
}

/**
 * Once signed in: on to `next`, by way of onboarding for an invitee. Throws
 * if the API can't say which, for the page to offer to try again.
 */
export async function finishSignIn(next: unknown) {
  go(await signedInDestination(next))
}

/** On from the sign-in page to `path`, for a visitor signed in already. */
export function leaveSignIn(path: string) {
  go(path)
}

/**
 * Once the invitee has a username: the welcome page, if the new Member hasn't
 * seen it (decision Q29), on the way to `next`.
 */
export function finishOnboarding(next: unknown, showWelcome: boolean) {
  go(showWelcome ? welcomePath(next) : safeNext(next))
}

/** From the welcome page, finished or skipped, on to `next`. */
export function leaveWelcome(next: unknown) {
  go(afterWelcome(next))
}

/** Ends the session, forgets the cached User, and goes to sign-in. */
export async function signOut() {
  await endSession()
  go(SIGN_IN_PATH)
}

/**
 * For a session the API no longer accepts (revoked, its User deactivated,
 * the auth secret rotated): ends it and goes to sign-in, to come back here.
 * The Worker lets a page through on the session cookie alone, so the cookie
 * has to go, or pages would keep sending the visitor round in a loop.
 */
export async function leaveDeadSession() {
  await endSession()
  go(signInPath(here()))
}

/** Resolves the next page against the session the API actually accepts. */
export async function signedInDestination(next: unknown, signal?: AbortSignal) {
  return (await resolveSignedInDestination(next, signal)).path
}

type LinkDestination =
  | Exclude<LinkSession, { kind: 'same-account' }>
  | { kind: 'ready'; path: string }
  | { kind: 'denied'; message: string }

/** A same-account link can continue only with the account it matched. */
export async function destinationForLink(
  email: string,
  userId: string,
  next: string
): Promise<LinkDestination> {
  try {
    const destination = await resolveSignedInDestination(next)
    const ready = { kind: 'ready', path: destination.path } as const
    if (destination.kind === 'member')
      return destination.userId === userId ? ready : { kind: 'other-account' }

    // The onboarding response does not identify the invitee. The session
    // matched a moment ago: if it can't be read now, try again rather than
    // ask to sign in with a code that may be used up.
    const session = await sessionForLink(email)
    if (session.kind === 'unknown')
      throw new Error('Could not check your session. Please try again.')
    if (session.kind !== 'same-account') return session
    return session.userId === userId ? ready : { kind: 'other-account' }
  } catch (error) {
    if (error instanceof APIError) {
      if (error.code === 401) return { kind: 'none' }
      if (error.code === 403) return { kind: 'denied', message: error.message }
    }
    throw error
  }
}

async function resolveSignedInDestination(next: unknown, signal?: AbortSignal) {
  try {
    const user = await api('me', {}, { cache: 'no-store', signal })
    return { kind: 'member', path: safeNext(next), userId: user.id } as const
  } catch (error) {
    if (isOnboardingError(error))
      return { kind: 'invitee', path: onboardingPath(next) } as const
    throw error
  }
}

// better-auth's sign-out clears the session cookie even when the session is
// no longer valid.
async function endSession() {
  // Requests this page already started now get 401s; they're expected.
  markSigningOut()
  await authClient()
    .signOut()
    .catch((e: unknown) => console.error('Sign-out failed', e))
  // Also drops values not written yet, which leaving the page would write.
  clearPersistentLocalState()
}
