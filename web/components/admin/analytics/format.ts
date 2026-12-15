import { dateTimeFormat } from 'common/util/intl'

/** A count, in full: 1,284. */
export const formatCount = (n: number) => Math.round(n).toLocaleString()

/** A duration: 85 ms, or 1.2 s from a second up. */
export const formatMs = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`

/** A share of a total, as 4.2%; a dash when there is no total. */
export const formatShare = (part: number, total: number) =>
  total > 0 ? `${((part / total) * 100).toFixed(part === 0 ? 0 : 1)}%` : '–'

// Hours are the browser's; days are UTC days, as the queries count them.
const hourFormat = dateTimeFormat(undefined, { hour: 'numeric' })
const dayFormat = dateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const hourDetailFormat = dateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
})

/** A bucket's label: its hour for a day's report, its date otherwise. */
export const formatBucket = (time: number, hourly: boolean, detailed = false) =>
  hourly
    ? (detailed ? hourDetailFormat : hourFormat).format(time)
    : `${dayFormat.format(time)}${detailed ? ' (UTC)' : ''}`
