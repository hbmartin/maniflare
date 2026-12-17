import { formatWithCommas } from 'common/util/format'
import { dateTimeFormat } from 'common/util/intl'

/** A count, in full: 1,284. */
export const formatCount = (n: number) => formatWithCommas(Math.round(n))

/** A duration: 85 ms, or 1.2 s from a second up. */
export const formatMs = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`

/** A share of a total, as 4.2%; a dash when there is no total. */
export const formatShare = (part: number, total: number) =>
  total > 0 ? `${((part / total) * 100).toFixed(part === 0 ? 0 : 1)}%` : '–'

// Hours are in the Member's timezone; days are UTC days, as the queries count them.
const dayOptions = { month: 'short', day: 'numeric', timeZone: 'UTC' } as const

/**
 * A bucket's label: its hour for a day's report ("3 PM"), its date otherwise
 * ("Dec 13"). `detailed` gives an hour its date ("Dec 13, 3:00 PM") and marks
 * a day as UTC.
 */
export function formatBucket(time: number, hourly: boolean, timeZone: string, detailed = false) {
  if (!hourly)
    return `${dateTimeFormat('en-US', dayOptions).format(time)}${detailed ? ' (UTC)' : ''}`
  return dateTimeFormat(
    'en-US',
    detailed
      ? { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
      : { timeZone, hour: 'numeric' }
  ).format(time)
}
