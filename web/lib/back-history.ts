const previousPathKey = 'maniflarePreviousPath'
export const historyChangeEvent = 'maniflare:historychange'

type NavigationEntry = { index: number; url: string | null }
export type BrowserNavigation = EventTarget & {
  currentEntry?: NavigationEntry | null
  entries?: () => NavigationEntry[]
}

export const browserNavigation = () =>
  (window as Window & { navigation?: BrowserNavigation }).navigation

export const recordedPreviousPath = (): string | null | undefined =>
  window.history.state?.[previousPathKey]

// Next replaces the initial history state as it starts. Install before that
// happens so reloads keep our metadata and the first entry gets a snapshot
// of its referrer before any client-side navigation changes the history.
// Use script text so build-time helpers can't leak into the inline script.
export const trackBackHistoryScript = `
  (() => {
    if ((window.navigation?.currentEntry?.index ?? -1) >= 0) return
    const key = ${JSON.stringify(previousPathKey)}
    const changed = ${JSON.stringify(historyChangeEvent)}
    const { history, location } = window
    const pushState = history.pushState.bind(history)
    const replaceState = history.replaceState.bind(history)

    function initialPreviousPath() {
      if (history.length <= 1) return null
      try {
        const referrer = new URL(document.referrer)
        return referrer.origin === location.origin ? referrer.pathname : null
      } catch {
        return null
      }
    }

    function withPreviousPath(state, path) {
      if (!state || typeof state !== 'object') return state
      if (Object.getPrototypeOf(state) !== Object.prototype) return state
      return { ...state, [key]: path }
    }

    history.pushState = (state, unused, url) => {
      pushState(withPreviousPath(state, location.pathname), unused, url)
      window.dispatchEvent(new Event(changed))
    }

    history.replaceState = (state, unused, url) => {
      const recorded = history.state?.[key]
      const previousPath =
        recorded === undefined ? initialPreviousPath() : recorded
      replaceState(withPreviousPath(state, previousPath), unused, url)
      window.dispatchEvent(new Event(changed))
    }
  })()
`
