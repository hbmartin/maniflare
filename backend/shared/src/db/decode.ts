import { getTableColumns, is } from 'drizzle-orm'
import { SQLiteTable } from 'drizzle-orm/sqlite-core'

import * as schema from 'common/db/schema'
import { Db, type D1Like, type DbOptions, type D1Row } from './client'

// D1 returns JSON columns as text and booleans as 0/1. Postgres returned
// parsed objects and true/false, and the ported code expects that, so rows
// are decoded by column name using the kinds declared in the Drizzle schema.
// A name can be a boolean in one table and text in another (`status`): only
// numeric 0/1 values are turned into booleans, so the text one is untouched.
// Booleans are also known by their camelCase name, since queries often alias
// them so (`is_bot as "isBot"`). Any other alias or expression comes back raw:
// read JSON with `->>` paths or parse it in the caller.

const jsonColumns: Record<string, true> = {}
const booleanColumns: Record<string, true> = {}

const camelize = (name: string) => name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())

for (const table of Object.values(schema)) {
  if (!is(table, SQLiteTable)) continue
  for (const column of Object.values(getTableColumns(table))) {
    if (column.columnType === 'SQLiteTextJson') jsonColumns[column.name] = true
    if (column.columnType === 'SQLiteBoolean') {
      booleanColumns[column.name] = true
      booleanColumns[camelize(column.name)] = true
    }
  }
}

export function decodeRow(row: D1Row): D1Row {
  for (const key in row) {
    const value = row[key]
    if (typeof value === 'string' && jsonColumns[key]) {
      // A JSON column always holds JSON. Text that isn't is a plain value
      // selected under the same name, and stays as it is.
      try {
        row[key] = JSON.parse(value)
      } catch {
        // not JSON
      }
    } else if ((value === 0 || value === 1) && booleanColumns[key]) {
      row[key] = value === 1
    }
  }
  return row
}

export const createDb = (d1: D1Like, opts: DbOptions = {}) =>
  new Db(d1, { decode: decodeRow, ...opts })
