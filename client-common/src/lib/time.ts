import dayjs from 'dayjs'
import relativeTime from 'dayjs/plugin/relativeTime'
import { DAY_MS } from 'common/util/time'
import { instanceTimezone } from 'common/instance-timezone'
import { dateTimeFormat } from 'common/util/intl'

dayjs.extend(relativeTime)

export function fromNow(time: number) {
  return dayjs(time).fromNow()
}

const FORMATTER = new Intl.DateTimeFormat('default', {
  dateStyle: 'medium',
  timeStyle: 'medium',
})

const FORMATTER_WITH_TIMEZONE = new Intl.DateTimeFormat('default', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
  timeZoneName: 'short',
})

export const formatTime = FORMATTER.format

/**
 * A date and time in the instance's timezone and en-US, so the server and
 * every browser render the same text: safe in server-rendered markup.
 */
export function formatInstanceTime(time: number | Date) {
  return dateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: instanceTimezone(),
  }).format(time)
}
export const formatTimeWithTimezone = FORMATTER_WITH_TIMEZONE.format

// Formatting today each call keeps the name right across a DST change.
export function getLocalTimezoneShort() {
  return dateTimeFormat('default', { timeZoneName: 'short' })
    .formatToParts(new Date())
    .find((part) => part.type === 'timeZoneName')?.value
}

export function formatJustDateShort(time: number) {
  return dayjs(time).format('MMM D, YYYY')
}

export function formatTimeShort(time: number) {
  return dayjs(time).format('MMM D, h:mma')
}

function formatJustTime(time: number) {
  return dayjs(time).format('h:mma')
}

export const getCountdownString = (endDate: Date, includeSeconds = false) => {
  const remainingTimeMs = endDate.getTime() - Date.now()
  const isPast = remainingTimeMs < 0

  const seconds = Math.floor(Math.abs(remainingTimeMs) / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)

  const hoursStr = `${hours % 24}h`
  const minutesStr = `${minutes % 60}m`
  const daysStr = days > 0 ? `${days}d` : ''
  const secondsStr = includeSeconds ? ` ${seconds % 60}s` : ''
  return `${
    isPast ? '-' : ''
  }${daysStr} ${hoursStr} ${minutesStr} ${secondsStr}`
}

export const getCountdownStringHoursMinutes = (endDate: Date) => {
  const remainingTimeMs = endDate.getTime() - Date.now()
  const isPast = remainingTimeMs < 0

  const seconds = Math.floor(Math.abs(remainingTimeMs) / 1000)
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)

  const hoursStr = `${hours % 24}h`
  const minutesStr = `${minutes % 60}m`

  return `${isPast ? '-' : ''} ${hoursStr} ${minutesStr}`
}
export const customFormatTime = (time: number) => {
  if (time > Date.now() - DAY_MS) {
    return formatJustTime(time)
  }
  return formatTimeShort(time)
}
