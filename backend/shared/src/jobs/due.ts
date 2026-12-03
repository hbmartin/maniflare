import { Cron } from 'croner'

import { JOB_NAMES, JOBS, type JobName } from './catalog'

// The cron trigger fires once a minute; at each firing every job whose
// schedule has a run in the minute ending then is due.

const TICK_MS = 60_000

/** Whether a pattern names an hour, day, month or weekday. */
export const keepsWallClock = (pattern: string) =>
  pattern
    .trim()
    .split(/\s+/)
    .slice(2)
    .some((field) => field !== '*')

// croner places a run that a DST change skips (02:30 in spring runs at
// 03:30) or repeats (01:30 in autumn runs the first time) consistently only
// when asked from before the change: asked from inside the change, it can
// answer with the next day, or with a run already past. So wall-clock
// patterns are asked from a few hours back and walked forward to the
// minute.
const LOOKBACK_MS = 3 * 60 * TICK_MS

/** Whether the pattern has a run in (scheduledTime - 1 minute, scheduledTime]. */
export function isDue(
  pattern: string,
  scheduledTime: number,
  timeZone: string
) {
  const wallClock = keepsWallClock(pattern)
  const cron = new Cron(pattern, {
    timezone: wallClock ? timeZone : 'UTC',
    paused: true,
  })
  const from = scheduledTime - TICK_MS
  let cursor = wallClock ? scheduledTime - LOOKBACK_MS : from
  // Enough steps for a pattern that runs every minute of the lookback.
  for (let i = 0; i < 400; i++) {
    const next = cron.nextRun(new Date(cursor))?.getTime()
    if (next === undefined || next > scheduledTime) return false
    if (next > from) return true
    cursor = next
  }
  return false
}

export const dueJobs = (scheduledTime: number, timeZone: string): JobName[] =>
  JOB_NAMES.filter((name) =>
    isDue(JOBS[name].schedule, scheduledTime, timeZone)
  )
