import { sql } from 'drizzle-orm'

// Epoch milliseconds: the SQLite stand-in for Postgres `default now()`.
export const nowMs = () => sql`(cast(unixepoch('subsec') * 1000 as integer))`

// A random lowercase hex id of 2 * bytes characters, standing in for Postgres
// random_alphanumeric(n) so raw-SQL inserts that omit the id keep working.
// Sized by entropy, not length: random_alphanumeric(8) is ~48 bits (6 bytes)
// and random_alphanumeric(12) ~71 bits (9 bytes). Fewer bits would make
// primary-key collisions likely on busy tables such as txns and contract_bets.
export const randomHexId = (bytes: number) =>
  sql.raw(`(lower(hex(randomblob(${bytes}))))`)

// A version-4 UUID, standing in for uuid_generate_v4() / gen_random_uuid().
export const randomUuid = () =>
  sql`(lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))))`

// A field of the row's JSON `data` blob, for generated columns that replace
// the Postgres *_populate_cols triggers.
export const fromData = (path: string) =>
  sql.raw(`json_extract(data, '$.${path}')`)

// Same, with the fallback the Postgres trigger or column default supplied.
export const fromDataOr = (path: string, fallback: number) =>
  sql.raw(`coalesce(json_extract(data, '$.${path}'), ${fallback})`)
