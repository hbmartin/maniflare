import { dateTimeFormat } from 'common/util/intl'

const DAY_MS = 86_400_000

/** From `start`, the time zone is `offset` milliseconds ahead of UTC. */
export type OffsetSegment = { start: number; offset: number }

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
 * `timeZone` if this runtime knows it, otherwise UTC. A browser with newer
 * tzdata than the Worker's ICU, or Chromium's `Etc/Unknown`, would otherwise
 * fail every request.
 */
export function supportedTimeZone(timeZone: string) {
  try {
    wallClock(timeZone)
    return timeZone
  } catch (error) {
    if (error instanceof RangeError) return 'UTC'
    throw error
  }
}

/**
 * The UTC offsets `timeZone` uses from `from` to `to`. The offset is checked
 * once a day and each change found by bisection, so two changes within one
 * day would be missed: no zone in use makes them.
 */
export function offsetSegments(timeZone: string, from: number, to: number): OffsetSegment[] {
  const format = wallClock(timeZone)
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
