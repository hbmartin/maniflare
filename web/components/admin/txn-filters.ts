import type { APIParams } from 'common/api/schema'
import { calendarDay } from 'common/util/dates'
import { HOUR_MS } from 'common/util/time'

// Admin → Transactions' filters live in its address (?member=…&kind=…&from=…
// &to=…&page=…), so a filtered list can be linked to, and the page renders it
// on the server.

export const TXN_PAGE_SIZE = 50

export type TxnFilters = {
  /** A Member's id: transactions they paid or received. */
  member?: string
  /** A transaction category. */
  kind?: string
  /** The first and last days, as YYYY-MM-DD, in the reader's timezone. */
  from?: string
  to?: string
  page: number
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** A real calendar date as YYYY-MM-DD: "2026-02-31" and "2026-13-01" aren't. */
function parseDate(date: string) {
  const match = DATE.exec(date)
  if (!match) return undefined
  const [year, month, day] = match.slice(1).map(Number)
  const utc = new Date(Date.UTC(year, month - 1, day))
  const real =
    utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day
  return real ? { year, month, day } : undefined
}

const one = (value: string | string[] | undefined) => {
  const first = Array.isArray(value) ? value[0] : value
  return first?.trim() || undefined
}

/** The filters in a URL's query; anything malformed is left out. */
export function readTxnFilters(query: Record<string, string | string[] | undefined>): TxnFilters {
  const day = (value: string | undefined) => (value && parseDate(value) ? value : undefined)
  const page = Number(one(query.page))
  return {
    member: one(query.member),
    kind: one(query.kind),
    from: day(one(query.from)),
    to: day(one(query.to)),
    page: Number.isInteger(page) && page > 0 ? page : 0,
  }
}

/** The filters as a URL query, without the empty ones. */
export function txnFiltersQuery(filters: TxnFilters) {
  const { page, ...rest } = filters
  const entries = Object.entries({ ...rest, page: page || undefined }).filter(
    ([, value]) => value !== undefined && value !== ''
  )
  return Object.fromEntries(entries.map(([key, value]) => [key, String(value)]))
}

/** The `txns` request for the filters: whole days in `timeZone`. */
export function txnRequest(filters: TxnFilters, timeZone: string): APIParams<'txns'> {
  const from = filters.from ? startOfDay(filters.from, timeZone) : undefined
  const to = filters.to ? startOfDay(filters.to, timeZone) : undefined
  return {
    limit: TXN_PAGE_SIZE,
    offset: filters.page * TXN_PAGE_SIZE,
    ...(filters.member && { userId: filters.member }),
    ...(filters.kind && { category: filters.kind }),
    // The API's bounds are exclusive.
    ...(from !== undefined && { after: from - 1 }),
    // The start of the day after: a day's 23 or 25 hours, near a clock change, included.
    ...(to !== undefined && { before: startOfDay(nextDay(filters.to!), timeZone) }),
  }
}

/**
 * The moment `date` (YYYY-MM-DD) begins in `timeZone`: its first instant,
 * which isn't always midnight. Where clocks go forward at midnight (Chile's
 * America/Santiago on 2026-09-06), the day starts at 1 AM. Local time only
 * moves forward through a day, so the start is found by searching the hours
 * around midnight UTC for the first instant whose date there is `date`.
 */
export function startOfDay(date: string, timeZone: string) {
  const parsed = parseDate(date)
  if (!parsed) return undefined
  const midnightUtc = Date.UTC(parsed.year, parsed.month - 1, parsed.day)
  // Every timezone's midnight is within 14 hours of UTC's.
  let before = midnightUtc - 15 * HOUR_MS
  let from = midnightUtc + 15 * HOUR_MS
  while (from - before > 1) {
    const middle = Math.floor((before + from) / 2)
    if (calendarDay(middle, timeZone) >= date) from = middle
    else before = middle
  }
  return from
}

/** The calendar day after `date` (YYYY-MM-DD). */
function nextDay(date: string) {
  const { year, month, day } = parseDate(date)!
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10)
}
