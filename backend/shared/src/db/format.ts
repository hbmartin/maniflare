// pg-promise's query-formatting grammar, emitting SQLite literals for D1.
// Values are inlined as escaped literals rather than bound, which keeps the
// existing call sites unchanged and sidesteps D1's 100-bound-parameter limit.
// Differences from pg-promise, all deliberate:
// - arrays and objects become JSON text (read arrays with json_each)
// - Dates become epoch milliseconds, matching the INTEGER timestamp columns
// - negative numbers are parenthesized, so `x-$1` can't become a `--` comment
// - NaN becomes null and ±Infinity becomes ±9e999 (SQLite has neither)
// - strings containing NUL are refused
// - placeholders inside quoted strings, quoted identifiers and comments are
//   left alone, so SQL that already holds formatted values (sql-builder's
//   fragments) can be formatted again without reading a value's text as a
//   placeholder
// - a named placeholder reads only the object's own properties: `${toString}`
//   is missing, not Object.prototype.toString

export class SqlFragment {
  constructor(readonly sql: string) {}
}

/** Inserted verbatim wherever a value is expected. Never wrap user input. */
export const rawSql = (sql: string) => new SqlFragment(sql)

const MODIFIER = '(\\^|~|#|:raw|:alias|:name|:json|:csv|:list|:value)?'
const NAME = `\\s*([a-zA-Z0-9$_.]+)${MODIFIER}\\s*`
// Quoted strings ('it''s'), quoted identifiers ("a", `a`, [a]) and comments,
// matched whole so the placeholders below are only found outside them. An
// unterminated quote matches nothing here and is scanned as code, as before.
const SKIPPED = [
  `'[^']*(?:''[^']*)*'`,
  `"[^"]*(?:""[^"]*)*"`,
  '`[^`]*(?:``[^`]*)*`',
  '\\[[^\\]]*\\]',
  '--[^\\n]*',
  '/\\*[\\s\\S]*?\\*/',
].join('|')
// The placeholder is tried first at each position, so `$[name]` is read as a
// placeholder rather than `[name]` as a quoted identifier.
const POSITIONAL = new RegExp(
  `\\$([1-9][0-9]{0,5})(?![0-9])${MODIFIER}|${SKIPPED}`,
  'g'
)
const NAMED = new RegExp(
  `\\$(?:\\{${NAME}\\}|\\(${NAME}\\)|<${NAME}>|\\[${NAME}\\]|\\/${NAME}\\/)|${SKIPPED}`,
  'g'
)
const SIMPLE_ALIAS = /^[a-z_][a-z0-9_$]*$/

type Formatter = (value: unknown) => string

export function format(query: string, values?: unknown): string {
  if (values === undefined) return query
  if (Array.isArray(values)) {
    return query.replace(
      POSITIONAL,
      (match, index?: string, modifier?: string) => {
        if (index === undefined) return match
        const i = Number(index)
        if (i > values.length)
          throw new Error(
            `Variable $${i} out of range. Parameters array length: ${values.length}`
          )
        return formatterFor(modifier)(resolve(values[i - 1], values))
      }
    )
  }
  if (isPlainObject(values)) {
    return query.replace(NAMED, (...groups: (string | undefined)[]) => {
      const at = [1, 3, 5, 7, 9].find((i) => groups[i] !== undefined)
      if (at === undefined) return groups[0] as string
      const value = property(values, groups[at] as string)
      return formatterFor(groups[at + 1])(resolve(value, values))
    })
  }
  return format(query, [values])
}

export const as = {
  format,
  value: (v: unknown) => literal(v),
  text: (v: unknown) => (v == null ? 'null' : text(String(v))),
  name: (v: unknown) => name(v),
  alias: (v: unknown) => alias(v),
  json: (v: unknown) => json(v),
  csv: (v: unknown) => csv(v),
}

function formatterFor(modifier: string | undefined): Formatter {
  switch (modifier) {
    case undefined:
      return literal
    case '^':
    case ':raw':
      return raw
    case '~':
    case ':name':
      return name
    case ':alias':
      return alias
    case '#':
    case ':value':
      return openValue
    case ':csv':
    case ':list':
      return csv
    case ':json':
      return json
    default:
      throw new Error(`Unknown modifier ${modifier}`)
  }
}

function literal(v: unknown): string {
  if (v == null) return 'null'
  if (v instanceof SqlFragment) return v.sql
  switch (typeof v) {
    case 'boolean':
      return v ? 'true' : 'false'
    case 'number':
      if (Number.isNaN(v)) return 'null'
      if (!Number.isFinite(v)) return v > 0 ? '9e999' : '(-9e999)'
      return v < 0 || Object.is(v, -0) ? `(${v})` : String(v)
    case 'bigint':
      return String(v).startsWith('-') ? `(${v})` : String(v)
    case 'string':
      return text(v)
  }
  if (v instanceof Date) {
    const ms = v.getTime()
    if (Number.isNaN(ms)) throw new Error('Invalid Date')
    return literal(ms)
  }
  if (v instanceof Uint8Array) return `X'${Buffer.from(v).toString('hex')}'`
  return text(JSON.stringify(v))
}

function text(s: string) {
  if (s.includes('\0')) throw new Error('Strings containing NUL are refused')
  return `'${s.replace(/'/g, "''")}'`
}

function raw(v: unknown) {
  if (v == null)
    throw new Error('Values null/undefined cannot be used as raw text.')
  if (v instanceof SqlFragment) return v.sql
  return typeof v === 'string' ? v : literal(v)
}

function openValue(v: unknown) {
  if (v == null) throw new Error('Open values cannot be null or undefined.')
  if (typeof v === 'number' || typeof v === 'bigint') return String(v)
  const s = literal(v)
  return s.startsWith("'") ? s.slice(1, -1) : s
}

function name(v: unknown): string {
  if (Array.isArray(v)) return v.map(name).join(',')
  if (isPlainObject(v)) return Object.keys(v).map(name).join(',')
  if (typeof v !== 'string' || !v.trim())
    throw new Error(`Invalid sql name: ${String(v)}`)
  if (v.trim() === '*') return '*'
  return `"${v.replace(/"/g, '""')}"`
}

function alias(v: unknown) {
  if (typeof v !== 'string' || !v.trim())
    throw new Error(`Invalid sql alias: ${String(v)}`)
  return v
    .split('.')
    .map((part) => (SIMPLE_ALIAS.test(part) ? part : name(part)))
    .join('.')
}

function csv(v: unknown) {
  if (Array.isArray(v)) return v.map(literal).join(',')
  if (isPlainObject(v)) return Object.values(v).map(literal).join(',')
  return literal(v)
}

function json(v: unknown) {
  return v == null ? 'null' : text(JSON.stringify(v))
}

function resolve(v: unknown, context: unknown) {
  return typeof v === 'function' ? v.call(context, context) : v
}

function property(values: Record<string, unknown>, path: string) {
  const [head, ...rest] = path.split('.')
  let current: unknown = values
  for (const key of head === 'this' ? rest : [head, ...rest]) {
    if (
      current == null ||
      typeof current !== 'object' ||
      !Object.prototype.hasOwnProperty.call(current, key)
    )
      throw new Error(`Property '${key}' doesn't exist.`)
    current = (current as Record<string, unknown>)[key]
  }
  return current
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return (
    typeof v === 'object' &&
    v !== null &&
    !Array.isArray(v) &&
    !(v instanceof Date) &&
    !(v instanceof Uint8Array) &&
    !(v instanceof SqlFragment)
  )
}
