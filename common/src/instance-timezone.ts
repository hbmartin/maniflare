// The instance timezone: where a day starts for betting streaks, quests,
// free loans and the daily puzzle, and the clock that scheduled jobs keep.
// The Operator sets INSTANCE_TIMEZONE (an IANA name such as Europe/London);
// the backend and the web app each tell this module where to read it.

import { dateTimeFormat } from 'common/util/intl'

export const DEFAULT_INSTANCE_TIMEZONE = 'America/Los_Angeles'

let source: () => string | undefined = () => undefined

/** Set once by the backend and by the web app. */
export const setInstanceTimezoneSource = (fn: () => string | undefined) => {
  source = fn
}

// Canonical names only (IANA has about 600, offsets a few thousand), so a
// string from a request, such as a cookie's, can't grow this set.
const canonical = new Set<string>()

/**
 * The canonical name of a timezone Intl accepts ("america/los_angeles" is
 * America/Los_Angeles), or undefined when it isn't one.
 */
export function canonicalTimezone(timeZone: string): string | undefined {
  if (canonical.has(timeZone)) return timeZone
  if (!timeZone || timeZone.length > 64) return undefined
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone
    canonical.add(name)
    return name
  } catch {
    return undefined
  }
}

export const isValidTimezone = (timeZone: string) => canonicalTimezone(timeZone) !== undefined

/** The configured timezone, or the default when unset or not a timezone. */
export function instanceTimezone(): string {
  const timeZone = source()?.trim()
  return timeZone && isValidTimezone(timeZone) ? timeZone : DEFAULT_INSTANCE_TIMEZONE
}

/** The date in the instance timezone, as YYYY-MM-DD. */
export const instanceDateString = (at: Date = new Date()) =>
  // The year, month and day toLocaleDateString('en-CA', …) would add.
  dateTimeFormat('en-CA', {
    timeZone: instanceTimezone(),
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).format(at)
