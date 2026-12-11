import { instanceTimezone } from 'common/instance-timezone'
import { dateTimeFormat } from 'common/util/intl'

export const MINUTE_MS = 60 * 1000
export const HOUR_MS = 60 * MINUTE_MS
export const DAY_MS = 24 * HOUR_MS
export const WEEK_MS = 7 * DAY_MS
export const MONTH_MS = 30 * DAY_MS
export const YEAR_MS = 365 * DAY_MS
export const HOUR_SECONDS = 60 * 60

export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms))

export const isAprilFools = (): boolean => {
  const sf = dateTimeFormat('en-US', {
    timeZone: instanceTimezone(),
    month: 'numeric',
    day: 'numeric',
  }).format(new Date())
  return sf === '4/1'
}
