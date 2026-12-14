import { dateTimeFormat } from 'common/util/intl'

const DAY_MS = 86_400_000
const MAX_CACHED_MONTHS = 128

/** From `start`, the time zone is `offset` milliseconds ahead of UTC. */
type OffsetSegment = Readonly<{ start: number; offset: number }>

const monthOffsets = new Map<string, OffsetSegment[]>()

const wallClock = (timeZone: string) =>
  dateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  })

/**
 * The runtime's name for `timeZone`, or UTC when unsupported. A browser with newer
 * tzdata than the Worker's ICU, or Chromium's `Etc/Unknown`, would otherwise
 * fail every request.
 */
export function supportedTimeZone(timeZone: string) {
  if (timeZone === 'UTC') return 'UTC'
  try {
    return wallClock(timeZone).resolvedOptions().timeZone
  } catch (error) {
    if (error instanceof RangeError) return 'UTC'
    throw error
  }
}

// Sample once a day and locate each offset change by bisection.
function findOffsetSegments(format: Intl.DateTimeFormat, from: number, to: number) {
  const offsetAt = (time: number) => {
    const parts: Record<string, number> = {}
    for (const { type, value } of format.formatToParts(time)) parts[type] = Number(value)
    const { year, month, day, hour, minute, second } = parts
    const wall = Date.UTC(year, month - 1, day, hour, minute, second)
    return wall - (time - (time % 1000))
  }

  const segments = [{ start: from, offset: offsetAt(from) }]
  for (let before = from; before < to;) {
    const after = Math.min(before + DAY_MS, to)
    const { offset } = segments[segments.length - 1]
    if (offsetAt(after) !== offset) {
      let unchanged = before
      let changed = after
      while (changed - unchanged > 1) {
        const middle = Math.floor((unchanged + changed) / 2)
        if (offsetAt(middle) === offset) unchanged = middle
        else changed = middle
      }
      segments.push({ start: changed, offset: offsetAt(changed) })
    }
    before = after
  }
  return segments
}

/** The UTC offsets in use from `from` through `to`, including both endpoints. */
export function offsetSegments(timeZone: string, from: number, to: number): OffsetSegment[] {
  if (timeZone === 'UTC') return [{ start: from, offset: 0 }]
  const format = wallClock(timeZone)
  if (from >= to) return findOffsetSegments(format, from, to)

  // Whole UTC months are reusable across refreshes. Scan partial months
  // directly so a short range doesn't pay for days it never touches.
  const segments: OffsetSegment[] = []
  for (let cursor = from; cursor < to;) {
    const date = new Date(cursor)
    const year = date.getUTCFullYear()
    const month = date.getUTCMonth()
    const monthStart = Date.UTC(year, month)
    const monthEnd = Date.UTC(year, month + 1)
    const end = Math.min(monthEnd, to)
    const parts =
      cursor === monthStart && end === monthEnd
        ? cachedMonth(timeZone, format, cursor, end)
        : findOffsetSegments(format, cursor, end)
    for (const segment of parts) {
      if (segment.offset !== segments.at(-1)?.offset) segments.push(segment)
    }
    cursor = end
  }
  return segments
}

function cachedMonth(timeZone: string, format: Intl.DateTimeFormat, start: number, end: number) {
  const key = `${timeZone}/${start}`
  const cached = monthOffsets.get(key)
  if (cached) monthOffsets.delete(key)
  const parts = cached ?? findOffsetSegments(format, start, end)
  monthOffsets.set(key, parts)
  if (monthOffsets.size > MAX_CACHED_MONTHS) {
    const oldestKey = monthOffsets.keys().next().value
    if (oldestKey !== undefined) monthOffsets.delete(oldestKey)
  }
  return parts
}

/**
 * SQL for the local calendar day of `time`, an epoch-milliseconds SQL
 * expression, as days since 1970-01-01: right for any time the segments
 * cover. Its placeholders are in `params`.
 */
export function localDaySql(time: string, segments: OffsetSegment[]) {
  const params: Record<string, number> = {}
  const cases = segments.slice(1).map(({ start }, i) => {
    params[`dayStart${i}`] = start
    params[`dayOffset${i}`] = segments[i].offset
    return `when ${time} < $(dayStart${i}) then $(dayOffset${i})`
  })
  params.dayOffset = segments[segments.length - 1].offset
  const offset = cases.length ? `case ${cases.join(' ')} else $(dayOffset) end` : '$(dayOffset)'
  return { sql: `cast((${time} + ${offset}) / ${DAY_MS} as integer)`, params }
}
