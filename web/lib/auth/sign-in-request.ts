import { type SignInLink } from 'common/auth/sign-in-link'
import { safeJsonParse } from 'common/util/json'
import { randomHex } from 'common/util/random'
import { MINUTE_MS } from 'common/util/time'

const PREFIX = 'maniflare-sign-in-request:'
const REQUEST_TTL_MS = 10 * MINUTE_MS
const normalizeEmail = (email: string) => email.trim().toLowerCase()

function readRequest(storage: Storage, key: string) {
  const request = safeJsonParse(storage.getItem(key)) as {
    email?: string
    expiresTime?: number
  } | null
  if (
    typeof request?.email === 'string' &&
    typeof request.expiresTime === 'number' &&
    request.expiresTime > Date.now()
  )
    return request
  storage.removeItem(key)
}

/** Records a request in this browser so the email can open in any tab. */
export function rememberSignInRequest(email: string) {
  try {
    const storage = window.localStorage
    for (let index = storage.length - 1; index >= 0; index--) {
      const key = storage.key(index)
      if (key?.startsWith(PREFIX)) readRequest(storage, key)
    }
    const requestId = randomHex(16)
    storage.setItem(
      PREFIX + requestId,
      JSON.stringify({
        email: normalizeEmail(email),
        expiresTime: Date.now() + REQUEST_TTL_MS,
      })
    )
    return requestId
  } catch {
    // Blocked storage still supports confirming on the page or typing a code.
    return undefined
  }
}

export function forgetSignInRequest(requestId: string) {
  try {
    window.localStorage.removeItem(PREFIX + requestId)
  } catch {}
}

export function takeMatchingSignInRequest(link: SignInLink) {
  if (!link.requestId) return false
  try {
    const storage = window.localStorage
    const key = PREFIX + link.requestId
    const request = readRequest(storage, key)
    if (request?.email !== normalizeEmail(link.email)) return false
    storage.removeItem(key)
    return true
  } catch {
    return false
  }
}
