import { instanceTimezone } from 'common/instance-timezone'
import { calendarDay, startOfDay } from 'common/util/dates'
import { dateTimeFormat } from 'common/util/intl'

// Where a day starts in the instance timezone: the boundary of betting
// streaks, daily quests and free loans. A day is 23 or 25 hours long on the
// two DST transitions, so nothing here steps by whole days.

/** How many ms past midnight the wall clock in `timeZone` reads at `at`. */
export function wallClockMsPastMidnight(at: Date, timeZone: string = instanceTimezone()): number {
  const parts = dateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(at)
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0)
  // '24' can appear for midnight in some engines; normalize to 0.
  const h = get('hour') % 24
  const m = get('minute')
  const s = get('second')
  return ((h * 60 + m) * 60 + s) * 1000 + at.getMilliseconds()
}

/**
 * When the day `now` falls on began in `timeZone`, in epoch ms: its first
 * instant. That isn't always midnight on the wall clock: where clocks skip
 * midnight it's 1 AM, and where they go back to midnight the day began at the
 * first of the two, so every instant of the day gives the same start.
 */
export function startOfDayMs(now: Date, timeZone: string = instanceTimezone()): number {
  // calendarDay always writes a real date, which startOfDay always finds.
  return startOfDay(calendarDay(now.getTime(), timeZone), timeZone)!
}
