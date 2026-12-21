import type { Column, DataFor, Insert, Row, TableName } from 'common/db/types'
import type { Queryable, Tx } from 'shared/db/client'
import {
  bulkUpdateDataSql,
  bulkUpdateSql,
  FieldOp,
  FieldVal,
  insertSql,
  updateDataSql,
  updateSql,
  upsertSql,
} from 'shared/db/write'

// Write helpers over D1. Bulk writes are chunked under D1's statement size
// limit. The awaited helpers run their statements in one atomic batch, or
// stage them when given a transaction. The *Query builders return SQL for
// callers that combine several writes into one `multi`.

export { FieldVal }

type ValOrFieldVal<R extends Record<string, any>> = {
  [key in keyof R]?: R[key] | FieldOp
}
/** Fields of the row's JSON `data`, plus the column that identifies the row. */
export type DataUpdate<T extends TableName> = ValOrFieldVal<DataFor<T>> & {
  [K in Column<T>]?: unknown
}

type Values = Record<string, unknown>

/**
 * A market's `data.answers` is a copy of its answers for lists, which only
 * denormalize-answers writes, with the revision it read them at (ADR 0009).
 * Another writer would leave that revision wrong.
 */
function refuseAnswersCopy(table: string, updates: Values[]) {
  if (table === 'contracts' && updates.some((u) => u.answers !== undefined))
    throw new Error("A market's copy of its answers is denormalize-answers' alone")
}

// A statement that does nothing, for a builder given no rows.
const NOTHING = 'select 1 where false'
const joined = (statements: string[]) => (statements.length ? statements.join(';\n') : NOTHING)

function getInsertQuery<T extends TableName>(table: T, values: Insert<T>) {
  return insertSql(table, [values as Values], { returning: true })[0]
}

/** Inserts one row and returns it, with its defaults filled in. */
export async function insert<T extends TableName>(db: Queryable, table: T, values: Insert<T>) {
  return await db.one<Row<T>>(getInsertQuery(table, values))
}

export function bulkInsertQuery<T extends TableName>(
  table: T,
  values: Insert<T>[],
  returnData = true
) {
  return joined(insertSql(table, values as Values[], { returning: returnData }))
}

export async function bulkInsert<T extends TableName>(
  db: Queryable,
  table: T,
  values: Insert<T>[]
) {
  await db.runStatements(insertSql(table, values as Values[]))
}

/** Updates the row whose `idField` matches and returns it. */
export async function update<T extends TableName>(
  db: Queryable,
  table: T,
  idField: Column<T>,
  values: Partial<Row<T>>
) {
  return await db.one<Row<T>>(updateSql(table, idField, values as Values))
}

export function bulkUpdateQuery<T extends TableName>(
  table: T,
  idFields: Column<T>[],
  values: Partial<Row<T>>[]
) {
  return joined(bulkUpdateSql(table, idFields, values as Values[]))
}

export async function bulkUpdate<T extends TableName>(
  db: Queryable,
  table: T,
  idFields: Column<T>[],
  values: Partial<Row<T>>[]
) {
  await db.runStatements(bulkUpdateSql(table, idFields, values as Values[]))
}

export async function bulkUpsert<T extends TableName>(
  db: Queryable,
  table: T,
  idField: Column<T> | Column<T>[],
  values: Insert<T>[],
  onConflict?: string
) {
  await db.runStatements(upsertSql(table, idField, values as Values[], { onConflict }))
}

export function bulkUpsertQuery<T extends TableName>(
  table: T,
  idField: Column<T> | Column<T>[],
  values: Insert<T>[],
  onConflict?: string,
  updateColumnExpressions?: Partial<Record<Column<T>, string>>
) {
  return joined(
    upsertSql(table, idField, values as Values[], {
      onConflict,
      updateExpressions: updateColumnExpressions as Record<string, string>,
    })
  )
}

export function bulkUpdateDataQuery<T extends TableName>(
  table: T,
  updates: (DataUpdate<T> & { id: string | number })[]
) {
  refuseAnswersCopy(table, updates as Values[])
  return joined(bulkUpdateDataSql(table, updates as any))
}

export async function bulkUpdateData<T extends TableName>(
  db: Queryable,
  table: T,
  updates: (DataUpdate<T> & { id: string | number })[]
) {
  refuseAnswersCopy(table, updates as Values[])
  await db.runStatements(bulkUpdateDataSql(table, updates as any))
}

/** A shallow merge into the row's JSON `data`, returning the row unless told not to. */
export function updateDataQuery<T extends TableName>(
  table: T,
  idField: Column<T>,
  data: DataUpdate<T>,
  opts?: { returning?: boolean }
) {
  refuseAnswersCopy(table, [data as Values])
  return updateDataSql(table, idField, data as Values, opts)
}

/** Replacement for firebase updateDoc: a shallow merge into `data`. */
export async function updateData<T extends TableName>(
  db: Queryable,
  table: T,
  idField: Column<T>,
  data: DataUpdate<T>
) {
  refuseAnswersCopy(table, [data as Values])
  await db.runStatements([updateDataSql(table, idField, data as Values, { returning: false })])
}

/** updateData in a transaction, for the row it makes: in `rows` once committed. */
export function updateDataReturning<T extends TableName>(
  tx: Tx,
  table: T,
  idField: Column<T>,
  data: DataUpdate<T>
) {
  return tx.stageReturning<Row<T>>(updateDataQuery(table, idField, data))
}
