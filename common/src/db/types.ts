import type { Table } from 'drizzle-orm'

import type * as schema from './schema'

// Row types for raw SQL over D1, derived from the Drizzle schema. Raw queries
// return columns by their SQL names (snake_case), so these map each table's
// columns by name rather than by the schema's camelCase property keys. JSON
// and boolean columns are decoded by the facade (shared/db/decode), so their
// types here are the decoded ones. Timestamps are epoch milliseconds.

type Schema = typeof schema
type TableOf<K extends keyof Schema> = Schema[K] extends Table
  ? Schema[K]
  : never

/** SQL table name → Drizzle table. */
export type Tables = {
  [K in keyof Schema as Schema[K] extends Table
    ? TableOf<K>['_']['name']
    : never]: TableOf<K>
}
export type TableName = keyof Tables

type Columns<T extends TableName> = Tables[T]['_']['columns']
type NameOf<C> = C extends { _: { name: infer N extends string } } ? N : never
type ColumnValue<C> = C extends {
  _: { data: infer D; notNull: infer N }
}
  ? N extends true
    ? D
    : D | null
  : never

/** A row as raw SQL returns it. */
export type Row<T extends TableName> = {
  [K in keyof Columns<T> as NameOf<Columns<T>[K]>]: ColumnValue<Columns<T>[K]>
}
export type Column<T extends TableName> = keyof Row<T> & string

type InsertColumn<C> = C extends {
  _: { generated: infer G; notNull: infer N; hasDefault: infer H }
}
  ? G extends undefined
    ? N extends true
      ? H extends true
        ? 'optional'
        : 'required'
      : 'optional'
    : 'generated'
  : never

type ColumnsWhere<T extends TableName, Kind> = {
  [K in keyof Columns<T>]: InsertColumn<Columns<T>[K]> extends Kind ? K : never
}[keyof Columns<T>]

/** The columns an insert takes: generated columns excluded. */
export type Insert<T extends TableName> = {
  [K in ColumnsWhere<T, 'required'> as NameOf<Columns<T>[K]>]: ColumnValue<
    Columns<T>[K]
  >
} & {
  [K in ColumnsWhere<T, 'optional'> as NameOf<Columns<T>[K]>]?: ColumnValue<
    Columns<T>[K]
  >
}

/** The type of a table's JSON `data` column, or `any` if it has none. */
export type DataFor<T extends TableName> = Row<T> extends { data: infer D }
  ? NonNullable<D>
  : any

// The row types written out by hand in domain modules (to keep the schema's
// own imports acyclic) must stay in step with the schema. This fails to
// compile if one drifts.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Check<T extends true> = T
export type _RowTypesMatch = [
  Check<Same<import('common/group').GroupResponse, Row<'groups'>>>,
  Check<Same<import('common/group-member').GroupMember, Row<'group_members'>>>,
  Check<Same<import('common/reaction').Reaction, Row<'user_reactions'>>>,
  Check<Same<import('common/leagues').league_row, Row<'leagues'>>>,
  Check<Same<import('common/user').UserBan, Row<'user_bans'>>>,
  Check<
    Same<
      import('common/chart-annotation').ChartAnnotation,
      Row<'chart_annotations'>
    >
  >
]
