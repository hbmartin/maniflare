import { INVITATION_TOKEN_PARAM } from 'common/auth/sign-in-link'

declare global {
  interface Window {
    __maniflareSignInFragment?: string
  }
}

const captureSignInFragment = (invitationTokenParam: string) => {
  if (window.location.pathname !== '/sign-in') return
  const { hash, pathname, search } = window.location
  const params = new URLSearchParams(hash.slice(1))
  if (!params.has('code') && !params.has(invitationTokenParam)) return
  window.history.replaceState(window.history.state, '', pathname + search)
  window.__maniflareSignInFragment = hash
}

// This runs before Next.js records the incoming URL in history.state.
// Keep the function self-contained so the inline script has no imports.
export const captureSignInFragmentScript = `(${captureSignInFragment})(${JSON.stringify(
  INVITATION_TOKEN_PARAM
)})`

function hasCredentials(fragment: string) {
  const params = new URLSearchParams(fragment)
  return params.has('code') || params.has(INVITATION_TOKEN_PARAM)
}

function stripSignInFragment(value: unknown) {
  if (typeof value !== 'string') return value
  const start = value.indexOf('#')
  return start >= 0 && hasCredentials(value.slice(start + 1))
    ? value.slice(0, start)
    : value
}

/** Removes link credentials from the address bar and the router's history entry. */
export function takeSignInFragment() {
  const initial = window.__maniflareSignInFragment
  delete window.__maniflareSignInFragment
  const { pathname, search, hash } = window.location
  const fromHash = hasCredentials(hash.slice(1))
  const fragment = fromHash ? hash : initial
  if (!fragment) return

  const state = window.history.state
  window.history.replaceState(
    state && typeof state === 'object'
      ? {
          ...state,
          as: stripSignInFragment(state.as),
          url: stripSignInFragment(state.url),
        }
      : state,
    '',
    pathname + search + (fromHash ? '' : hash)
  )
  return { fragment, fromDocument: !fromHash }
}
