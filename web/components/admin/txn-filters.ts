import type { APIParams } from 'common/api/schema'
import { DAY_MS } from 'common/util/time'
import { dateTimeFormat } from 'common/util/intl'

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

const one = (value: string | string[] | undefined) => {
  const first = Array.isArray(value) ? value[0] : value
  return first?.trim() || undefined
}

/** The filters in a URL's query; anything malformed is left out. */
export function readTxnFilters(query: Record<string, string | string[] | undefined>): TxnFilters {
  const day = (value: string | undefined) => (value && DATE.test(value) ? value : undefined)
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
    ...(to !== undefined && { before: startOfDay(nextDay(filters.to!), timeZone) ?? to + DAY_MS }),
  }
}

/** The moment `date` (YYYY-MM-DD) begins in `timeZone`. */
export function startOfDay(date: string, timeZone: string) {
  const match = DATE.exec(date)
  if (!match) return undefined
  const [, year, month, day] = match.map(Number)
  const asUtc = Date.UTC(year, month - 1, day)
  if (!Number.isFinite(asUtc)) return undefined
  // Midnight there is midnight UTC less the offset; the offset may differ
  // either side of a clock change, so check it at the first guess.
  const guess = asUtc - offsetAt(asUtc, timeZone)
  return asUtc - offsetAt(guess, timeZone)
}

const nextDay = (date: string) => new Date(Date.parse(date) + DAY_MS).toISOString().slice(0, 10)

/** How far `timeZone`'s clock is ahead of UTC at `time`, in ms. */
function offsetAt(time: number, timeZone: string) {
  const parts = dateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(time)
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value)
  const wall = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second')
  )
  return wall - Math.floor(time / 1000) * 1000
}
