/**
 * The current time in epoch milliseconds, as SQL: what Postgres's now() was,
 * in the INTEGER timestamp columns' unit. The schema's defaults use the same
 * expression.
 */
export const NOW_MS = `cast(unixepoch('subsec') * 1000 as integer)`
