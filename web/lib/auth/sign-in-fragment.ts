declare global {
  interface Window {
    __maniflareSignInFragment?: string
  }
}

const captureSignInFragment = () => {
  if (window.location.pathname !== '/sign-in') return
  const { hash, pathname, search } = window.location
  if (!new URLSearchParams(hash.slice(1)).has('code')) return
  window.history.replaceState(window.history.state, '', pathname + search)
  window.__maniflareSignInFragment = hash
}

// This runs before Next.js records the incoming URL in history.state.
// Keep the function self-contained so the inline script has no imports.
export const captureSignInFragmentScript = `(${captureSignInFragment})()`

function stripCodeFragment(value: unknown) {
  if (typeof value !== 'string') return value
  const start = value.indexOf('#')
  return start >= 0 && new URLSearchParams(value.slice(start + 1)).has('code')
    ? value.slice(0, start)
    : value
}

/** Removes link credentials from the address bar and the router's history entry. */
export function takeSignInFragment() {
  const initial = window.__maniflareSignInFragment
  delete window.__maniflareSignInFragment
  const { pathname, search, hash } = window.location
  const hasCode = new URLSearchParams(hash.slice(1)).has('code')
  const fragment = hasCode ? hash : initial
  if (!fragment) return

  const state = window.history.state
  window.history.replaceState(
    state && typeof state === 'object'
      ? {
          ...state,
          as: stripCodeFragment(state.as),
          url: stripCodeFragment(state.url),
        }
      : state,
    '',
    pathname + search + (hasCode ? '' : hash)
  )
  return { fragment, fromDocument: !hasCode }
}
