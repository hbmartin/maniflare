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

const checked: Record<string, boolean> = {}

export function isValidTimezone(timeZone: string) {
  if (!(timeZone in checked)) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone })
      checked[timeZone] = true
    } catch {
      checked[timeZone] = false
    }
  }
  return checked[timeZone]
}

/** The configured timezone, or the default when unset or not a timezone. */
export function instanceTimezone(): string {
  const timeZone = source()?.trim()
  return timeZone && isValidTimezone(timeZone)
    ? timeZone
    : DEFAULT_INSTANCE_TIMEZONE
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
