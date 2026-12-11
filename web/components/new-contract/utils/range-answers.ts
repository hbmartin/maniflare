import dayjs, { Dayjs } from 'dayjs'

import { numberFormat } from 'common/util/intl'
import { CreateableOutcomeType } from 'common/contract'
import { MAX_MULTI_NUMERIC_ANSWERS } from 'common/multi-numeric'

// Answers and midpoints for MULTI_NUMERIC and DATE markets. Each answer is a
// range ("10 - 20", "Above 50", "Q1 2026", "Before 2027") and its midpoint is
// the value it stands for in the expected value. Midpoints are always read
// back from the answer text, so ranges the creator types or edits get them too.

export function getRangeMidpoints(
  outcomeType: CreateableOutcomeType | null,
  answers: string[],
  max: number | undefined
) {
  if (outcomeType === 'MULTI_NUMERIC') return getNumericMidpoints(answers, max)
  if (outcomeType === 'DATE') return getDateMidpoints(answers)
  return []
}

// Numeric ranges

const TARGET_NUMERIC_RANGES = 5
const NICE_STEPS = [1, 2, 2.5, 5, 10]

export function generateNumericRangeAnswers(
  min: number,
  max: number,
  shouldAnswersSumToOne: boolean
) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return []

  const rough = (max - min) / TARGET_NUMERIC_RANGES
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)))
  const step =
    (NICE_STEPS.find((s) => s * magnitude >= rough) ?? 10) * magnitude

  // Round boundaries, with the creator's min and max at the ends.
  const bounds = [min]
  for (
    let b = round(Math.floor(min / step) * step + step);
    b < max;
    b = round(b + step)
  ) {
    if (b > min) bounds.push(b)
  }
  bounds.push(max)

  return bounds
    .slice(0, -1)
    .slice(0, MAX_MULTI_NUMERIC_ANSWERS)
    .map((start, i) =>
      shouldAnswersSumToOne
        ? `${formatNumber(start)} - ${formatNumber(bounds[i + 1])}`
        : `Above ${formatNumber(start)}`
    )
}

const BELOW_PATTERN = /\b(below|under|less|fewer|up to)\b|</i
const NUMBER_PATTERN =
  /(^|[^\d.])(-?)(\d[\d,]*(?:\.\d+)?|\.\d+)([kKMB](?![a-zA-Z]))?/g
const SUFFIXES: Record<string, number> = { k: 1e3, K: 1e3, M: 1e6, B: 1e9 }

export function getNumericMidpoints(answers: string[], max?: number) {
  const numbers = answers.map(parseNumbers)
  const firsts = numbers.map((n) => n[0] as number | undefined)
  const step = getTypicalStep(numbers, firsts)

  return numbers.map((nums, i) => {
    // "10 - 20"
    if (nums.length >= 2) return round((nums[0] + nums[1]) / 2)
    const x = nums[0]
    if (x === undefined) return NaN
    // "Below 0": open below, as wide as its neighbours
    if (BELOW_PATTERN.test(answers[i])) return step ? round(x - step / 2) : x
    // "Above 50" or "50": up to the next range, the max, or one step more
    const next = firsts.slice(i + 1).find((n) => n !== undefined)
    const upper =
      next !== undefined && next > x
        ? next
        : max !== undefined && max > x
        ? max
        : step
        ? x + step
        : undefined
    return upper === undefined ? x : round((x + upper) / 2)
  })
}

function parseNumbers(text: string) {
  const numbers: number[] = []
  const pattern = new RegExp(NUMBER_PATTERN.source, 'g')
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text))) {
    const [, , sign, digits, suffix] = match
    const value = parseFloat(digits.replace(/,/g, ''))
    if (!Number.isFinite(value)) continue
    numbers.push((sign ? -1 : 1) * value * (suffix ? SUFFIXES[suffix] : 1))
  }
  return numbers
}

function getTypicalStep(numbers: number[][], firsts: (number | undefined)[]) {
  const widths = numbers
    .filter((n) => n.length >= 2)
    .map((n) => Math.abs(n[1] - n[0]))
  const defined = firsts.filter((n): n is number => n !== undefined)
  const gaps = defined.slice(1).map((n, i) => Math.abs(n - defined[i]))
  return [...widths, ...gaps].find((w) => w > 0)
}

const round = (n: number) => Number(n.toPrecision(12))

const formatNumber = (n: number) =>
  numberFormat('en-US', { maximumFractionDigits: 6 }).format(n)

// Date ranges

type Period = { start: number; end: number } // ms, end exclusive
type DateUnit = 'day' | 'month' | 'quarter' | 'year'

const MONTHS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
]
const BEFORE_PATTERN = /^(before|by)\s+/i
const MAX_YEAR_RANGES = 10

// Reads "2026", "2025 - 2026", "Q1 2026", "Jan 2026", "Jan 5, 2026" or
// "2026-01-05" as the span of time it names.
export function parseDatePeriod(text: string): Period | undefined {
  const t = text.trim()
  let m: RegExpExecArray | null

  if ((m = /^(\d{4})\s*[-–]\s*(\d{4})$/.exec(t))) {
    const [from, to] = [+m[1], +m[2]]
    if (to < from) return undefined
    return toPeriod(yearStart(from), yearStart(to + 1))
  }
  if ((m = /^(\d{4})$/.exec(t))) {
    const start = yearStart(+m[1])
    return toPeriod(start, start.add(1, 'year'))
  }
  if ((m = /^Q([1-4])\s*(\d{4})$/i.exec(t))) {
    const start = dayjs(new Date(+m[2], (+m[1] - 1) * 3, 1))
    return toPeriod(start, start.add(3, 'month'))
  }
  if ((m = /^([a-z]{3,})\.?\s+(\d{4})$/i.exec(t))) {
    const month = monthIndex(m[1])
    if (month < 0) return undefined
    const start = dayjs(new Date(+m[2], month, 1))
    return toPeriod(start, start.add(1, 'month'))
  }
  if ((m = /^([a-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(t)))
    return dayPeriod(+m[3], monthIndex(m[1]), +m[2])
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t)))
    return dayPeriod(+m[1], +m[2] - 1, +m[3])
  return undefined
}

export function getDateMidpoints(answers: string[]) {
  const parsed = answers.map((answer) => {
    const text = answer.trim()
    return {
      isBefore: BEFORE_PATTERN.test(text),
      period: parseDatePeriod(text.replace(BEFORE_PATTERN, '')),
    }
  })

  return parsed.map(({ isBefore, period }, i) => {
    if (!period) return NaN
    if (!isBefore) return Math.round((period.start + period.end) / 2)

    // "Before 2027" stands for the span since the previous threshold.
    const cutoff = period.start
    const prev = parsed[i - 1]
    const next = parsed[i + 1]
    const prevCutoff = prev?.isBefore ? prev.period?.start : undefined
    const nextCutoff = next?.isBefore ? next.period?.start : undefined
    const lower =
      prevCutoff !== undefined && prevCutoff < cutoff
        ? prevCutoff
        : nextCutoff !== undefined && nextCutoff > cutoff
        ? cutoff - (nextCutoff - cutoff)
        : cutoff - (period.end - period.start)
    return Math.round((lower + cutoff) / 2)
  })
}

// Splits the creator's date range into days, months, quarters or years,
// whichever gives a readable number of ranges.
export function generateDateRangeAnswers(
  minString: string,
  maxString: string,
  shouldAnswersSumToOne: boolean
) {
  const first = parseDatePeriod(minString)
  const last = parseDatePeriod(maxString)
  if (!first || !last || last.end <= first.start) return []

  const end = dayjs(last.end)
  let start = dayjs(first.start)
  const days = end.diff(start, 'day')
  const months = end.diff(start, 'month')

  let unit: DateUnit
  let size = 1
  if (days <= MAX_MULTI_NUMERIC_ANSWERS) {
    unit = 'day'
  } else if (months <= 12) {
    unit = 'month'
    start = start.startOf('month')
  } else if (months <= 24) {
    unit = 'quarter'
    start = start.startOf('month').month(Math.floor(start.month() / 3) * 3)
  } else {
    unit = 'year'
    start = start.startOf('year')
    size = Math.ceil(
      (end.subtract(1, 'ms').year() - start.year() + 1) / MAX_YEAR_RANGES
    )
  }

  const add = (d: Dayjs) =>
    unit === 'quarter' ? d.add(3 * size, 'month') : d.add(size, unit)

  const answers: string[] = []
  for (
    let s = start;
    s.isBefore(end) && answers.length < MAX_MULTI_NUMERIC_ANSWERS;
    s = add(s)
  ) {
    const next = add(s)
    if (!shouldAnswersSumToOne) {
      answers.push(`Before ${formatDate(next, unit)}`)
    } else if (unit === 'year' && size > 1) {
      const lastYear = Math.min(next.year() - 1, end.subtract(1, 'ms').year())
      answers.push(
        lastYear > s.year() ? `${s.year()} - ${lastYear}` : `${s.year()}`
      )
    } else {
      answers.push(formatDate(s, unit))
    }
  }
  return answers.length >= 2 ? answers : []
}

// The last moment of the creator's date range, if it can be read.
export function getDateRangeEnd(maxString: string) {
  const period = parseDatePeriod(maxString)
  return period ? dayjs(period.end).subtract(1, 'minute') : undefined
}

function formatDate(d: Dayjs, unit: DateUnit) {
  if (unit === 'day') return d.format('MMM D, YYYY')
  if (unit === 'month') return d.format('MMM YYYY')
  if (unit === 'quarter') return `Q${Math.floor(d.month() / 3) + 1} ${d.year()}`
  return `${d.year()}`
}

const yearStart = (year: number) => dayjs(new Date(year, 0, 1))

const monthIndex = (name: string) =>
  MONTHS.indexOf(name.slice(0, 3).toLowerCase())

function dayPeriod(year: number, month: number, day: number) {
  if (month < 0 || month > 11) return undefined
  const start = dayjs(new Date(year, month, day))
  if (start.date() !== day || start.month() !== month) return undefined
  return toPeriod(start, start.add(1, 'day'))
}

const toPeriod = (start: Dayjs, end: Dayjs): Period => ({
  start: start.valueOf(),
  end: end.valueOf(),
})
