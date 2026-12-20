// The date rule (dev-docs/ui-style-guide.md, "Dates and times"), as plain
// functions of a time, the current time and a timezone: the server and the
// browser give the same text for the same three, in en-US.

import { dateTimeFormat } from './intl'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const yearOf = (time: number, timeZone: string) =>
  dateTimeFormat('en-US', { timeZone, year: 'numeric' }).format(time)

/** "Dec 25" in the year of `now`, otherwise "Jun 1, 2027". */
export function formatDate(time: number, now: number, timeZone: string) {
  const sameYear = yearOf(time, timeZone) === yearOf(now, timeZone)
  return dateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(time)
}

/** "Dec 25, 11:59 PM", with the year when it isn't `now`'s. */
export function formatDateAndTime(time: number, now: number, timeZone: string) {
  const sameYear = yearOf(time, timeZone) === yearOf(now, timeZone)
  return dateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  }).format(time)
}

/**
 * The calendar day `time` falls on in `timeZone`, as YYYY-MM-DD: a key for
 * grouping by day that agrees with the dates shown in that timezone.
 */
export function calendarDay(time: number, timeZone: string) {
  return dateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(time)
}

const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** A real calendar date as YYYY-MM-DD: "2026-02-31" and "2026-13-01" aren't. */
function parseCalendarDay(date: string) {
  const match = CALENDAR_DAY.exec(date)
  if (!match) return undefined
  const [year, month, day] = match.slice(1).map(Number)
  const utc = new Date(Date.UTC(year, month - 1, day))
  const real =
    utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day
  return real ? { year, month, day } : undefined
}

/** Whether `date` is a real calendar date as YYYY-MM-DD. */
export const isCalendarDay = (date: string) => parseCalendarDay(date) !== undefined

/**
 * The moment `date` (YYYY-MM-DD) begins in `timeZone`: its first instant,
 * which isn't always midnight. Where clocks go forward at midnight (Chile's
 * America/Santiago on 2026-09-06), the day starts at 1 AM. Where they go back
 * to midnight (Cuba's America/Havana on 2026-11-01), midnight comes twice and
 * the day starts at the first. Local time only moves forward through a day,
 * so the start is found by searching the hours around midnight UTC for the
 * first instant whose date there is `date`.
 */
export function startOfDay(date: string, timeZone: string) {
  const parsed = parseCalendarDay(date)
  if (!parsed) return undefined
  const midnightUtc = Date.UTC(parsed.year, parsed.month - 1, parsed.day)
  // Every timezone's midnight is within 14 hours of UTC's.
  let before = midnightUtc - 15 * HOUR
  let from = midnightUtc + 15 * HOUR
  while (from - before > 1) {
    const middle = Math.floor((before + from) / 2)
    if (calendarDay(middle, timeZone) >= date) from = middle
    else before = middle
  }
  return from
}

/**
 * The calendar day `days` after `date` (YYYY-MM-DD), or before it when
 * `days` is negative; undefined if `date` isn't one.
 */
export function addCalendarDays(date: string, days: number) {
  const parsed = parseCalendarDay(date)
  if (!parsed) return undefined
  const { year, month, day } = parsed
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

const nextDay = (date: string) => addCalendarDays(date, 1)

/**
 * How many calendar days in `timeZone` from the day `from` falls on to the
 * day `to` falls on: 1 from 11 PM to half past midnight.
 */
export function calendarDaysBetween(from: number, to: number, timeZone: string) {
  const a = parseCalendarDay(calendarDay(from, timeZone))!
  const b = parseCalendarDay(calendarDay(to, timeZone))!
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY
  )
}

/**
 * The calendar days `from` through `to` (YYYY-MM-DD) in `timeZone`, as
 * instants: `start` is the first of `from`, and `end` the first of the day
 * after `to`, so the last day is whole, to its final millisecond, even when
 * a clock change makes it 23 or 25 hours long. An end whose day is missing,
 * or isn't a date, is left open.
 */
export function dayBounds(from: string | undefined, to: string | undefined, timeZone: string) {
  const dayAfter = to ? nextDay(to) : undefined
  return {
    start: from ? startOfDay(from, timeZone) : undefined,
    end: dayAfter ? startOfDay(dayAfter, timeZone) : undefined,
  }
}

/** The full date and time, for a tooltip: "Dec 25, 2026, 11:59 PM PST". */
export function formatFullDateTime(time: number, timeZone: string) {
  return dateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(time)
}

/** A span of time, coarsest unit first: "45s", "5m", "3h", "1 day", "9 days". */
export function formatSpan(ms: number) {
  const span = Math.max(0, ms)
  if (span < MINUTE) return `${Math.floor(span / SECOND)}s`
  if (span < HOUR) return `${Math.floor(span / MINUTE)}m`
  if (span < DAY) return `${Math.floor(span / HOUR)}h`
  const days = Math.floor(span / DAY)
  return days === 1 ? '1 day' : `${days} days`
}

/**
 * When something happened: relative under 7 days ("45s ago", "2h ago",
 * "3 days ago"), then the date ("Dec 25", "Jun 1, 2027").
 */
export function formatPast(time: number, now: number, timeZone: string) {
  const ago = now - time
  // A time well ahead isn't past: its date, never "just now". A clock a
  // little behind the server's still reads "just now".
  if (ago < -MINUTE) return formatDate(time, now, timeZone)
  if (ago < SECOND) return 'just now'
  if (ago < 7 * DAY) return `${formatSpan(ago)} ago`
  return formatDate(time, now, timeZone)
}

/**
 * When a deadline falls: "in 9 days" under 30 days ("in 30s" in the last
 * minute), otherwise "Dec 25". A deadline that has passed reads as its date:
 * pair it with a past-tense verb ("Closed Dec 25").
 */
export function formatDeadline(time: number, now: number, timeZone: string) {
  const left = time - now
  if (left > 0 && left < 30 * DAY) return `in ${formatSpan(left)}`
  return formatDate(time, now, timeZone)
}

export type DateFormat = 'past' | 'deadline' | 'date' | 'date-time'

export function formatAs(format: DateFormat, time: number, now: number, timeZone: string) {
  switch (format) {
    case 'past':
      return formatPast(time, now, timeZone)
    case 'deadline':
      return formatDeadline(time, now, timeZone)
    case 'date':
      return formatDate(time, now, timeZone)
    case 'date-time':
      return formatDateAndTime(time, now, timeZone)
  }
}

const untilNextUnitSize = (span: number) =>
  span < MINUTE ? SECOND : span < HOUR ? MINUTE : span < DAY ? HOUR : DAY

// Until the next unit boundary of a span: "5m" turns into "6m" (or "4m")
// one millisecond past it.
const untilNextUnit = (span: number) => {
  const unit = untilNextUnitSize(span)
  return unit - (span % unit)
}

/**
 * How long until `formatAs(format, time, now)` gives other text, at most a
 * day; undefined once it never will (bar the year turning).
 */
export function msUntilChange(format: DateFormat, time: number, now: number) {
  if (format === 'past') {
    const ago = now - time
    // A time a little ahead of this clock reads "just now" until it is a second past.
    if (ago < SECOND) return Math.min(SECOND - ago, DAY)
    if (ago >= 7 * DAY) return undefined
    return Math.min(untilNextUnit(ago), 7 * DAY - ago)
  }
  if (format === 'deadline') {
    const left = time - now
    if (left <= 0) return undefined
    if (left >= 30 * DAY) return Math.min(left - 30 * DAY + 1, DAY)
    return (left % untilNextUnitSize(left)) + 1
  }
  return undefined
}
