import { as, format } from './format'

// SQLite statements for the shared write helpers (insert, upsert, bulk update,
// and firebase-style updates of a JSON `data` column). Bulk builders return
// several statements, each kept under D1's 100 KB statement limit; run them
// with `multi` or stage them one by one inside a transaction.

export const MAX_STATEMENT_BYTES = 90_000
// SQLite's default limit on function arguments is 127; json_set takes 1 + 2n.
const MAX_JSON_SET_PAIRS = 60

type Values = Record<string, unknown>

const bytes = (s: string) => Buffer.byteLength(s, 'utf8')

/** Groups `items` so each group, joined with `sep` and wrapped in `fixedBytes`, fits a statement. */
export function chunkBySize<T>(
  items: T[],
  render: (item: T) => string,
  fixedBytes: number,
  sep = ',',
  extraBytes: (item: T) => number = () => 0
) {
  const groups: { items: T[]; parts: string[] }[] = []
  let size = fixedBytes
  for (const item of items) {
    const part = render(item)
    const partSize = bytes(part) + bytes(sep) + extraBytes(item)
    if (fixedBytes + partSize > MAX_STATEMENT_BYTES)
      throw new Error(
        `A single row of ${partSize} bytes exceeds the D1 statement limit`
      )
    const last = groups[groups.length - 1]
    if (last && size + partSize <= MAX_STATEMENT_BYTES) {
      last.items.push(item)
      last.parts.push(part)
      size += partSize
    } else {
      groups.push({ items: [item], parts: [part] })
      size = fixedBytes + partSize
    }
  }
  return groups
}

/** `head + rows + tail` statements, each under the byte limit. */
export function chunkStatements(
  head: string,
  rows: string[],
  sep: string,
  tail = ''
) {
  return chunkBySize(rows, (r) => r, bytes(head) + bytes(tail), sep).map(
    (g) => head + g.parts.join(sep) + tail
  )
}

/**
 * `head + rows + tail` as one string of statements, each under the byte
 * limit, for `multi` or `runStatements`; empty for no rows.
 */
export const chunkedSql = (
  head: string,
  rows: string[],
  sep: string,
  tail = ''
) => chunkStatements(head, rows, sep, tail).join(';\n')

const sameColumns = (a: string[], b: string[]) =>
  a.length === b.length && a.every((c) => b.includes(c))

/**
 * Consecutive rows that have the same columns, in order. Each run is written
 * with its own column list, so a column only some rows have is neither
 * dropped nor written as NULL over a default or an existing value.
 */
const runsByColumns = (rows: Values[]) => {
  const runs: { columns: string[]; rows: Values[] }[] = []
  for (const row of rows) {
    const columns = Object.keys(row)
    const last = runs[runs.length - 1]
    if (last && sameColumns(last.columns, columns)) last.rows.push(row)
    else runs.push({ columns, rows: [row] })
  }
  return runs
}
const rowLiteral = (row: Values, columns: string[]) =>
  `(${columns.map((c) => as.value(row[c])).join(',')})`

export function insertSql(
  table: string,
  rows: Values[],
  opts: { returning?: boolean; onConflict?: string } = {}
) {
  return runsByColumns(rows).flatMap(({ columns, rows }) =>
    chunkStatements(
      `insert into ${as.name(table)} (${as.name(columns)}) values `,
      rows.map((row) => rowLiteral(row, columns)),
      ',',
      (opts.onConflict ? ` on ${opts.onConflict}` : '') +
        (opts.returning ? ' returning *' : '')
    )
  )
}

/**
 * Inserts, or on a key conflict updates every non-key column from the new row
 * (or from `updateExpressions`, which may refer to `excluded."col"`).
 */
export function upsertSql(
  table: string,
  keyColumns: string | string[],
  rows: Values[],
  opts: { onConflict?: string; updateExpressions?: Record<string, string> } = {}
) {
  const keys = typeof keyColumns === 'string' ? [keyColumns] : keyColumns
  const target = opts.onConflict ?? `conflict (${as.name(keys)})`
  return runsByColumns(rows).flatMap(({ columns, rows }) => {
    const assigns = columns
      .filter((c) => !keys.includes(c))
      .map(
        (c) =>
          `${as.name(c)} = ${
            opts.updateExpressions?.[c] ?? `excluded.${as.name(c)}`
          }`
      )
    return insertSql(table, rows, {
      onConflict: `${target} ${
        assigns.length ? `do update set ${assigns.join(', ')}` : 'do nothing'
      }`,
    })
  })
}

export function updateSql(table: string, idField: string, values: Values) {
  if (!(idField in values)) throw new Error(`missing ${idField} in values`)
  const assigns = Object.keys(values)
    .filter((c) => c !== idField)
    .map((c) => `${as.name(c)} = ${as.value(values[c])}`)
  return `update ${as.name(table)} set ${assigns.join(', ')} where ${as.name(
    idField
  )} = ${as.value(values[idField])} returning *`
}

/** Updates each row matched by `idFields` with that row's other columns. */
export function bulkUpdateSql(
  table: string,
  idFields: string[],
  rows: Values[]
) {
  const t = as.name(table)
  return runsByColumns(rows).flatMap(({ columns: rowColumns, rows }) => {
    const missing = idFields.filter((f) => !rowColumns.includes(f))
    if (missing.length) throw new Error(`missing ${missing} in a row`)
    const updateColumns = rowColumns.filter((c) => !idFields.includes(c))
    if (!updateColumns.length) return []
    const columns = [...idFields, ...updateColumns]
    return chunkStatements(
      `with v (${as.name(columns)}) as (values `,
      rows.map((row) => rowLiteral(row, columns)),
      ',',
      `) update ${t} set ${updateColumns
        .map((c) => `${as.name(c)} = v.${as.name(c)}`)
        .join(', ')} from v where ${idFields
        .map((f) => `${t}.${as.name(f)} = v.${as.name(f)}`)
        .join(' and ')}`
    )
  })
}

// --- JSON data column ---

/** An update to one field of `data`, applied as an expression over the current JSON. */
export class FieldOp {
  constructor(
    readonly first: boolean,
    readonly apply: (expr: string, path: string) => string
  ) {}
}

const assertFinite = (name: string, n: number) => {
  if (typeof n !== 'number' || !Number.isFinite(n))
    throw new Error(`FieldVal.${name}: expected a finite number, got ${n}`)
}
const assertStrings = (name: string, values: unknown[]) => {
  if (values.some((v) => v == null))
    throw new Error(
      `FieldVal.${name}: got null/undefined in values: ${JSON.stringify(
        values
      )}`
    )
}

/** `json('…')` keeps JSON types (true stays true) where a plain SQL value would not. */
const jsonValue = (v: unknown) => `json(${as.value(JSON.stringify(v))})`
// json() around subquery results: JSON subtypes don't survive a subquery boundary.
const arrayOf = (expr: string, path: string) =>
  `coalesce(json_extract(${expr}, ${path}), '[]')`

export const FieldVal = {
  // Adds n to a number the field already holds. A missing, null or non-numeric
  // field fails the write: money counters have no safe starting value.
  increment: (n: number) => {
    assertFinite('increment', n)
    return new FieldOp(
      false,
      (expr, path) =>
        `json_set(${expr}, ${path}, iif(json_type(${expr}, ${path}) in ('integer', 'real'), json_extract(${expr}, ${path}) + ${as.value(
          n
        )}, json('increment of a missing or non-numeric field')))`
    )
  },
  // Adds n to a field for which missing or null means 0.
  incrementFromZero: (n: number) => {
    assertFinite('incrementFromZero', n)
    return new FieldOp(
      false,
      (expr, path) =>
        `json_set(${expr}, ${path}, coalesce(json_extract(${expr}, ${path}), 0) + ${as.value(
          n
        )})`
    )
  },
  delete: () =>
    new FieldOp(true, (expr, path) => `json_remove(${expr}, ${path})`),
  arrayConcat: (...values: string[]) => {
    assertStrings('arrayConcat', values)
    return new FieldOp(
      false,
      (expr, path) =>
        `json_set(${expr}, ${path}, json((select json_group_array(value) from (select value from json_each(${arrayOf(
          expr,
          path
        )}) union all select value from json_each(${as.value(values)})))))`
    )
  },
  // With no values, removes nothing: `not in (null)` would drop every element.
  arrayRemove: (...values: string[]) => {
    assertStrings('arrayRemove', values)
    const filter = values.length
      ? ` where value not in (${as.csv(values)})`
      : ''
    return new FieldOp(
      false,
      (expr, path) =>
        `json_set(${expr}, ${path}, json((select json_group_array(value) from json_each(${arrayOf(
          expr,
          path
        )})${filter})))`
    )
  },
}

const pathOf = (key: string) => {
  if (key.includes('"')) throw new Error(`Unsupported JSON key: ${key}`)
  return as.value(`$."${key}"`)
}

/** `expr` with the update applied: a shallow merge, like Postgres's `data || patch`. */
export function patchDataExpr(expr: string, update: Values) {
  const plain: [string, unknown][] = []
  const ops: [string, FieldOp][] = []
  for (const [key, value] of Object.entries(update)) {
    if (value instanceof FieldOp) ops.push([key, value])
    else if (value !== undefined) plain.push([key, value])
  }
  ops.sort(([, a], [, b]) => Number(b.first) - Number(a.first))
  let result = expr
  for (const [key, op] of ops) result = op.apply(result, pathOf(key))
  for (let i = 0; i < plain.length; i += MAX_JSON_SET_PAIRS) {
    const pairs = plain
      .slice(i, i + MAX_JSON_SET_PAIRS)
      .map(([key, value]) => `${pathOf(key)}, ${jsonValue(value)}`)
    result = `json_set(${result}, ${pairs.join(', ')})`
  }
  return result
}

export function updateDataSql(
  table: string,
  idField: string,
  update: Values,
  opts: { returning?: boolean } = {}
) {
  const { [idField]: id, ...rest } = update
  if (!id) throw new Error(`Missing id field ${idField} in data`)
  return format(`update $1:name set data = $2:raw where $3:name = $4$5:raw`, [
    table,
    patchDataExpr('data', rest),
    idField,
    id,
    opts.returning === false ? '' : ' returning *',
  ])
}

/** One shallow merge per row, as `case` arms, chunked under the statement limit. */
export function bulkUpdateDataSql(
  table: string,
  updates: (Values & { id: string | number })[],
  idField = 'id'
) {
  if (!updates.length) return []
  const id = as.name(idField)
  const overhead = 100 + 2 * bytes(id) + bytes(as.name(table))
  return chunkBySize(
    updates,
    ({ id: rowId, ...rest }) =>
      `when ${as.value(rowId)} then ${patchDataExpr('data', rest)}`,
    overhead,
    '\n',
    // each row's id also goes in the `in (…)` list
    (u) => bytes(as.value(u.id)) + 1
  ).map(
    ({ items, parts }) =>
      `update ${as.name(table)} set data = case ${id}\n${parts.join(
        '\n'
      )}\nelse data end where ${id} in (${as.csv(items.map((u) => u.id))})`
  )
}
