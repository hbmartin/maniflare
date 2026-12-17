import { createContext, useContext, useEffect, useState } from 'react'

import {
  canonicalTimezone,
  DEFAULT_INSTANCE_TIMEZONE,
  isValidTimezone,
} from 'common/instance-timezone'
import { useEvent } from 'client-common/hooks/use-event'
import { usePageShownCount } from 'web/hooks/use-page-visible'

// Dates show in the Member's own timezone (dev-docs/ui-style-guide.md). The
// browser saves its timezone to this cookie, so the server renders the same
// text the browser will. A value that starts with "!" was chosen in Settings,
// and the browser leaves it alone.
export const TIMEZONE_COOKIE = 'maniflare-tz'
const CHOSEN = '!'
const YEAR_SECONDS = 365 * 24 * 60 * 60

export type SavedTimezone = { timeZone: string; chosen: boolean }

/** The timezone a Cookie header carries, if it is one. */
export function readTimezoneCookie(cookieHeader: string | undefined): SavedTimezone | undefined {
  const match = cookieHeader?.match(new RegExp(`(?:^|;\\s*)${TIMEZONE_COOKIE}=([^;]*)`))
  if (!match) return undefined
  let value: string
  try {
    value = decodeURIComponent(match[1])
  } catch {
    return undefined
  }
  const chosen = value.startsWith(CHOSEN)
  // The canonical name, so formatters cached by timezone see one spelling.
  const timeZone = canonicalTimezone(chosen ? value.slice(CHOSEN.length) : value)
  return timeZone ? { timeZone, chosen } : undefined
}

function writeTimezoneCookie(saved: SavedTimezone) {
  const value = encodeURIComponent((saved.chosen ? CHOSEN : '') + saved.timeZone)
  const secure = window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `${TIMEZONE_COOKIE}=${value}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax${secure}`
}

export const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * The timezone dates render in, and the time the page was rendered: the
 * server and the browser start from both, so they write the same text.
 */
export const DateContext = createContext<{
  timeZone: string
  renderedAt: number
  /** Whether the Member chose the timezone in Settings. */
  chosen: boolean
  /** Choose a timezone, or undefined to follow the browser's. */
  chooseTimezone: (timeZone: string | undefined) => void
}>({
  timeZone: DEFAULT_INSTANCE_TIMEZONE,
  renderedAt: 0,
  chosen: false,
  chooseTimezone: () => {},
})

export const useMemberTimezone = () => useContext(DateContext).timeZone

// Set once the first page has hydrated: from then on a date that mounts can
// start from the current time, as nothing on the server must match it.
let hydrated = false
export const isHydrated = () => hydrated

/**
 * The timezone to render in: the one the page was rendered with, then the
 * browser's own, which it saves for the next page. A timezone chosen in
 * Settings stays. Each time the page is shown again (a laptop that travelled,
 * a choice made in another tab), it reads the cookie and the browser again.
 */
export function useTimezoneState(rendered: SavedTimezone | undefined, instanceTimezone: string) {
  const [saved, setSavedState] = useState(
    () => rendered ?? { timeZone: instanceTimezone, chosen: false }
  )
  // Unchanged keeps the same object, so the page doesn't render again.
  const setSaved = useEvent((next: SavedTimezone) =>
    setSavedState((previous) =>
      previous.timeZone === next.timeZone && previous.chosen === next.chosen ? previous : next
    )
  )
  const shown = usePageShownCount()
  useEffect(() => {
    hydrated = true
    const cookie = readTimezoneCookie(document.cookie)
    if (cookie?.chosen) setSaved(cookie)
    else followBrowser(cookie, setSaved)
  }, [shown, setSaved])
  const chooseTimezone = useEvent((timeZone: string | undefined) => {
    if (timeZone === undefined) {
      followBrowser(undefined, setSaved)
    } else if (isValidTimezone(timeZone)) {
      const chosen = { timeZone, chosen: true }
      writeTimezoneCookie(chosen)
      setSaved(chosen)
    }
  })
  return { ...saved, chooseTimezone }
}

function followBrowser(
  cookie: SavedTimezone | undefined,
  setSaved: (saved: SavedTimezone) => void
) {
  const own = { timeZone: browserTimezone(), chosen: false }
  if (!isValidTimezone(own.timeZone)) return
  if (cookie?.timeZone !== own.timeZone || cookie.chosen) writeTimezoneCookie(own)
  setSaved(own)
}
