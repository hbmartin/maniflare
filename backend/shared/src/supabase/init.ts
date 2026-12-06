import type { Queryable, Tx } from 'shared/db/client'
import { as, format } from 'shared/db/format'
import { getDb } from 'shared/runtime/db'

// The database is D1, through the pg-promise-shaped facade in shared/db. The
// names here are kept so the code ported from Postgres reads the same.

export type SupabaseDirectClient = Queryable
export type SupabaseTransaction = Tx
export type SupabaseDirectClientTimeout = Queryable

/** The request's D1 database. Postgres connection options are ignored. */
export const createSupabaseDirectClient = (_opts?: unknown) => getDb()

/** pg-promise's `pgp.as` formatting helpers, on the facade's formatter. */
export const pgp = { as: { ...as, format } }
