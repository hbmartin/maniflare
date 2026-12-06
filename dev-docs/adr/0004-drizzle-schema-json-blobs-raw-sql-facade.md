# Drizzle owns the schema; queries stay raw SQL through a pg-promise-shaped facade

The D1 schema is defined in Drizzle, which generates the row types and the D1 migrations and merges better-auth's tables. Every kept table that already stores a whole `common/` object in a JSON `data` column keeps that pattern. These include markets, bets, txns, notifications, users, private users, comments and per-user market metrics. SQLite generated columns replace the Postgres triggers that copied fields out of `data`; the other tables have plain columns. The existing hand-written SQL is ported to SQLite and run through a thin facade that keeps pg-promise's `one`/`oneOrNone`/`many`/`none`/`multi`/`tx` calls and placeholder grammar, so hundreds of call sites change only in SQL dialect, not in shape.

## Considered Options

- **Fully normalized tables queried with Drizzle's builder.** Cleaner, but it would rewrite every query and every `common/` type at once, on top of the platform move.
- **Hand-written SQL migrations with no ORM.** Fewer dependencies, but row types would be maintained by hand and better-auth's schema generation would not plug in.

## Consequences

The facade inlines values as escaped SQLite literals rather than bound parameters, which keeps call sites unchanged and avoids D1's 100-bound-parameter limit; its escaping is security-critical and covered by tests. New code may use Drizzle's query builder.
