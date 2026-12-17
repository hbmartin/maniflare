import type { APIParams } from 'common/api/schema'
import { dayBounds, isCalendarDay } from 'common/util/dates'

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

const one = (value: string | string[] | undefined) => {
  const first = Array.isArray(value) ? value[0] : value
  return first?.trim() || undefined
}

/** The filters in a URL's query; anything malformed is left out. */
export function readTxnFilters(query: Record<string, string | string[] | undefined>): TxnFilters {
  const day = (value: string | undefined) => (value && isCalendarDay(value) ? value : undefined)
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
  const { start, end } = dayBounds(filters.from, filters.to, timeZone)
  return {
    limit: TXN_PAGE_SIZE,
    offset: filters.page * TXN_PAGE_SIZE,
    ...(filters.member && { userId: filters.member }),
    ...(filters.kind && { category: filters.kind }),
    // The API's bounds are exclusive.
    ...(start !== undefined && { after: start - 1 }),
    ...(end !== undefined && { before: end }),
  }
}
