import { isLocalPath } from 'common/util/safe-url'

// The link in a sign-in code email, which signs in with one click: the
// sign-in page, with the email, the code and where to go next in the
// fragment. Browsers never send a fragment to the server, so the code stays
// out of request logs and Referer headers. The page reads it, drops it from
// the address bar, and signs in with the code as if it had been typed.

/** Where to go once signed in: a path on this site, or home. */
export function safeNext(next: unknown) {
  return isLocalPath(next) &&
    !next.startsWith('/sign-in') &&
    !next.startsWith('/onboarding')
    ? next
    : '/'
}

export const SIGN_IN_REQUEST_HEADER = 'x-maniflare-sign-in-request'
export const AUTOMATIC_SIGN_IN_HEADER = 'x-maniflare-automatic-sign-in'
export const SIGN_IN_CONFIRMATION_REQUIRED = 'SIGN_IN_CONFIRMATION_REQUIRED'

export const isSignInRequestId = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 32 && /^[a-f0-9]+$/.test(value)

export type SignInLink = {
  email: string
  code: string
  next: string
  requestId?: string
}

/** The link that signs `email` in with `code`, then goes to `next`. */
export function signInLink(
  origin: string,
  link: { email: string; code: string; next?: unknown; requestId?: unknown }
) {
  const params = new URLSearchParams({ email: link.email, code: link.code })
  const next = safeNext(link.next)
  if (next !== '/') params.set('next', next)
  if (isSignInRequestId(link.requestId)) params.set('requestId', link.requestId)
  return `${origin}/sign-in#${params.toString()}`
}

/** The email, code and next of a sign-in link's fragment, if it has them. */
export function readSignInLink(hash: string): SignInLink | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const email = params.get('email')?.trim()
  const code = params.get('code')?.trim()
  if (!email || !code) return undefined
  const requestId = params.get('requestId')
  return {
    email,
    code,
    next: safeNext(params.get('next')),
    ...(isSignInRequestId(requestId) && { requestId }),
  }
}
