import { format } from './format'
import { hasReturning, isNoOp, isWrite, splitStatements } from './statements'

// The slice of D1's API the facade uses; D1Database satisfies it.
export type D1Like = {
  prepare(query: string): D1StatementLike
  batch(statements: D1StatementLike[]): Promise<D1ResultLike[]>
}
export type D1StatementLike = { all(): Promise<D1ResultLike> }
export type D1ResultLike = {
  results?: Record<string, unknown>[]
  meta?: { changes?: number }
}

export type D1Row = Record<string, any>
type Result = { rows: D1Row[]; changes: number }

/**
 * strict: reads run at once; writes are staged until the transaction's
 *   callback returns, then committed as one atomic batch. A read after a
 *   staged write, or a write whose result is needed, throws: read first,
 *   compute, then write.
 * flushOnResult: those cases flush the staged writes and run immediately,
 *   giving up atomicity across the flush. For code not yet restructured.
 */
export type TxMode = 'strict' | 'flushOnResult'

export type DbOptions = {
  decode?: (row: D1Row) => D1Row
  txMode?: TxMode
  onFlush?: (statement: string) => void
}

export class QueryResultError extends Error {
  constructor(
    message: string,
    readonly query: string
  ) {
    super(message)
  }
}

export class DbError extends Error {
  // Postgres SQLSTATE equivalents, so existing `err.code === '23505'` checks hold.
  readonly code: string | undefined
  constructor(
    cause: unknown,
    readonly query: string
  ) {
    const message = cause instanceof Error ? cause.message : String(cause)
    super(message)
    this.code = SQLSTATE.find(([pattern]) => pattern.test(message))?.[1]
  }
}

const SQLSTATE: [RegExp, string][] = [
  [/UNIQUE constraint failed/, '23505'],
  [/FOREIGN KEY constraint failed/, '23503'],
  [/NOT NULL constraint failed/, '23502'],
  [/CHECK constraint failed/, '23514'],
]

export abstract class Queryable {
  constructor(
    protected readonly d1: D1Like,
    protected readonly opts: DbOptions
  ) {}

  protected abstract run(statements: string[], needsResult: boolean): Promise<Result[]>

  private async single(query: string, values: unknown, needsResult = true) {
    const sql = format(query, values)
    const statements = splitStatements(sql)
    if (statements.length !== 1)
      throw new QueryResultError(`Expected one statement, got ${statements.length}; use multi`, sql)
    const [result] = await this.run(statements, needsResult)
    return { sql, ...result }
  }

  async manyOrNone<T = any>(query: string, values?: unknown): Promise<T[]> {
    return (await this.single(query, values)).rows as T[]
  }

  async many<T = any>(query: string, values?: unknown): Promise<T[]> {
    const { sql, rows } = await this.single(query, values)
    if (!rows.length) throw new QueryResultError('No data returned from the query.', sql)
    return rows as T[]
  }

  async oneOrNone<T = any>(
    query: string,
    values?: unknown,
    cb?: (row: any) => T
  ): Promise<T | null> {
    const { sql, rows } = await this.single(query, values)
    if (rows.length > 1) throw new QueryResultError('Multiple rows were not expected.', sql)
    const row = rows[0] ?? null
    return cb ? cb(row) : (row as T | null)
  }

  async one<T = any>(query: string, values?: unknown, cb?: (row: any) => T): Promise<T> {
    const { sql, rows } = await this.single(query, values)
    if (!rows.length) throw new QueryResultError('No data returned from the query.', sql)
    if (rows.length > 1) throw new QueryResultError('Multiple rows were not expected.', sql)
    return cb ? cb(rows[0]) : (rows[0] as T)
  }

  async none(query: string, values?: unknown): Promise<null> {
    const { sql, rows } = await this.single(query, values, false)
    if (rows.length) throw new QueryResultError('No return data was expected.', sql)
    return null
  }

  async map<T>(
    query: string,
    values: unknown,
    cb: (row: any, index: number, rows: any[]) => T
  ): Promise<T[]> {
    return (await this.single(query, values)).rows.map(cb)
  }

  /** rowCount is the rows returned, or for a write without `returning`, the rows changed. */
  async result(query: string, values?: unknown) {
    const { sql, rows, changes } = await this.single(query, values)
    return {
      rows,
      rowCount: isWrite(sql) && !hasReturning(sql) ? changes : rows.length,
    }
  }

  /** Runs every statement in one atomic batch and returns each one's rows. */
  async multi<T = any>(query: string, values?: unknown): Promise<T[][]> {
    const statements = splitStatements(format(query, values))
    const needsResult = statements.some((s) => !isNoOp(s) && (!isWrite(s) || hasReturning(s)))
    if (needsResult) return (await this.run(statements, true)).map((r) => r.rows as T[])
    // Only writes: the no-ops a builder returns for no rows can go.
    const writes = statements.filter((s) => !isNoOp(s))
    if (writes.length) await this.run(writes, false)
    return statements.map(() => [])
  }

  /**
   * Runs already-formatted write statements, such as the chunks a bulk
   * builder in ./write returns: staged in a transaction, one atomic batch
   * otherwise.
   */
  async runStatements(statements: string[]): Promise<void> {
    // A builder's string may hold several statements (its chunks).
    const writes = statements
      .flatMap((s) => splitStatements(s))
      .filter((s) => s.trim() && !isNoOp(s))
    const reads = writes.filter((s) => !isWrite(s) || hasReturning(s))
    if (reads.length)
      throw new QueryResultError(
        'runStatements takes writes without returning; use multi',
        reads[0]
      )
    if (writes.length) await this.run(writes, false)
  }

  /** pg-promise's signature: `tx(cb)` or `tx(options, cb)`. */
  abstract tx<T>(...args: TxArgs<T, Tx>): Promise<T>
  abstract txIf<T>(...args: TxArgs<T, Tx>): Promise<T>

  protected execute(statements: string[]) {
    return execute(this.d1, statements, this.opts.decode)
  }
}

export type TxArgs<T, Q> =
  | [cb: (tx: Q) => Promise<T>]
  | [opts: { mode?: TxMode }, cb: (tx: Q) => Promise<T>]

export class Db extends Queryable {
  constructor(d1: D1Like, opts: DbOptions = {}) {
    super(d1, opts)
  }

  protected run(statements: string[]) {
    return this.execute(statements)
  }

  async tx<T>(...args: TxArgs<T, Tx>): Promise<T> {
    const [opts, cb] = args.length === 1 ? [{}, args[0]] : args
    const tx = new Tx(this.d1, {
      ...this.opts,
      txMode: opts.mode ?? this.opts.txMode,
    })
    const result = await cb(tx)
    await tx.commit()
    tx.committed()
    return result
  }

  txIf<T>(...args: TxArgs<T, Tx>) {
    return this.tx(...args)
  }
}

/** A staged statement. Its rows are there once the transaction commits. */
type Staged<T = D1Row> = { readonly sql: string; rows: T[] }

export class Tx extends Queryable {
  private staged: Staged[] = []
  private onCommit: (() => void)[] = []

  protected async run(statements: string[], needsResult: boolean) {
    const writes = statements.some(isWrite)
    if (writes && !needsResult) {
      for (const sql of statements) this.staged.push({ sql, rows: [] })
      return statements.map(() => ({ rows: [], changes: 0 }))
    }
    const strict = (this.opts.txMode ?? 'strict') === 'strict'
    if (strict && writes)
      throw new Error(
        `Strict transaction: the result of "${preview(
          statements
        )}" is needed, so it can't be staged. Compute it before writing.`
      )
    if (this.staged.length) {
      if (strict)
        throw new Error(
          `Strict transaction: "${preview(
            statements
          )}" runs after a staged write. Read first, then write.`
        )
      this.opts.onFlush?.(statements[0])
      await this.commit()
    }
    return this.execute(statements)
  }

  /** Nested transactions join this one. */
  async tx<T>(...args: TxArgs<T, Tx>): Promise<T> {
    return (args.length === 1 ? args[0] : args[1])(this)
  }

  txIf<T>(...args: TxArgs<T, Tx>) {
    return this.tx(...args)
  }

  /** Stages a check that aborts the whole batch if `violation` returns a row. */
  assert(violation: string, values?: unknown) {
    const sql = `insert into _assertions (ok) select 0 where exists (${format(violation, values)})`
    this.staged.push({ sql, rows: [] })
  }

  /**
   * Stages one write with `returning`, for a result needed only once it's
   * committed, as for a response or a broadcast: its `rows` are filled in as
   * the transaction commits. They come from the batch itself, so no read
   * after it can fail and make a committed change look like it didn't happen.
   */
  stageReturning<T = any>(query: string, values?: unknown): { readonly rows: T[] } {
    const staged: Staged<any> = { sql: format(query, values), rows: [] }
    this.staged.push(staged)
    return staged
  }

  /**
   * Runs `fn` once the transaction has committed, as broadcasts of what it
   * wrote should; not at all if it fails.
   */
  afterCommit(fn: () => void) {
    this.onCommit.push(fn)
  }

  async commit() {
    const staged = this.staged
    this.staged = []
    const results = await this.execute(staged.map((s) => s.sql))
    staged.forEach((s, i) => (s.rows = results[i].rows))
  }

  /** Runs the afterCommit callbacks, once the outermost commit is done. */
  committed() {
    const callbacks = this.onCommit
    this.onCommit = []
    for (const fn of callbacks) {
      try {
        fn()
      } catch (e) {
        console.error('afterCommit callback failed', e)
      }
    }
  }
}

const preview = (statements: string[]) => statements[0].slice(0, 80)

async function execute(
  d1: D1Like,
  statements: string[],
  decode?: (row: D1Row) => D1Row
): Promise<Result[]> {
  if (!statements.length) return []
  try {
    const results =
      statements.length === 1
        ? [await d1.prepare(statements[0]).all()]
        : await d1.batch(statements.map((s) => d1.prepare(s)))
    return results.map((r) => {
      const rows = (r.results ?? []) as D1Row[]
      return {
        rows: decode ? rows.map(decode) : rows,
        changes: r.meta?.changes ?? 0,
      }
    })
  } catch (e) {
    throw new DbError(e, statements.join(';\n'))
  }
}

/**
 * Runs `fn` once `db`'s transaction has committed, if it is one (Tx
 * afterCommit), or now: what a write announces must not go out for a
 * transaction that fails.
 */
export const onceCommitted = (db: Queryable, fn: () => void) => {
  if (db instanceof Tx) db.afterCommit(fn)
  else fn()
}
