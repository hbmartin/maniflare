import { instanceTimezone } from 'common/instance-timezone'
import { dateTimeFormat } from 'common/util/intl'

// Where a day starts in the instance timezone: the boundary of betting
// streaks, daily quests and free loans. A day is 23 or 25 hours long on the
// two DST transitions, so neither function steps by whole days.

/** How many ms past midnight the wall clock in `timeZone` reads at `at`. */
export function wallClockMsPastMidnight(
  at: Date,
  timeZone: string = instanceTimezone()
): number {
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
 * The most recent midnight in `timeZone`, in epoch ms. First pass: subtract
 * however many ms `now` is past midnight on the wall clock. On a DST
 * transition day wall-clock ms != elapsed ms, so that lands an hour off; the
 * second pass reads the wall clock at the candidate and nudges it home
 * (exactly 0, a no-op, on other days).
 */
export function startOfDayMs(
  now: Date,
  timeZone: string = instanceTimezone()
): number {
  let start = now.getTime() - wallClockMsPastMidnight(now, timeZone)
  const drift = wallClockMsPastMidnight(new Date(start), timeZone)
  if (drift !== 0) {
    const halfDay = 12 * 60 * 60 * 1000
    start += drift > halfDay ? 24 * 60 * 60 * 1000 - drift : -drift
  }
  return start
}
