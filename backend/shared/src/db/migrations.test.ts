import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'

// The D1 migrations, applied in order to an in-memory SQLite, and the views
// and triggers of the hand-written ones exercised directly.

type SqliteDb = {
  exec(sql: string): void
  prepare(sql: string): {
    all(...params: unknown[]): Record<string, unknown>[]
    get(...params: unknown[]): Record<string, unknown> | undefined
  }
}
// Through getBuiltinModule because Jest 29's resolver predates node:sqlite.
const sqliteModule = (
  process as unknown as {
    getBuiltinModule?: (
      id: string
    ) => { DatabaseSync: new (path: string) => SqliteDb } | undefined
  }
).getBuiltinModule?.('node:sqlite')
const describeSqlite = sqliteModule ? describe : describe.skip

const migrationsDir = resolve(__dirname, '../../../../migrations')

function migratedDb() {
  const db = new (
    sqliteModule as { DatabaseSync: new (p: string) => SqliteDb }
  ).DatabaseSync(':memory:')
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), 'utf8')
    for (const statement of sql.split('--> statement-breakpoint'))
      db.exec(statement)
  }
  return db
}

describeSqlite('D1 migrations', () => {
  let db: SqliteDb
  beforeEach(() => {
    db = migratedDb()
  })

  const insertBet = (id: string, data: Record<string, unknown>) =>
    db.exec(
      `insert into contract_bets (bet_id, contract_id, updated_time, data)
       values ('${id}', 'm1', 1, '${JSON.stringify(data)}')`
    )
  const setBet = (id: string, data: Record<string, unknown>) =>
    db.exec(
      `update contract_bets set data = '${JSON.stringify(
        data
      )}' where bet_id = '${id}'`
    )
  const trades = () =>
    Object.fromEntries(
      db
        .prepare('select user_id, trades from user_stats order by user_id')
        .all()
        .map((r) => [r.user_id, r.trades])
    )

  it('counts trades, but not redemptions, API bets or empty orders', () => {
    insertBet('b1', { userId: 'u1', amount: 10 })
    insertBet('b2', { userId: 'u1', amount: -5 })
    insertBet('b3', { userId: 'u1', amount: 10, isRedemption: true })
    insertBet('b4', { userId: 'u1', amount: 10, isApi: true })
    insertBet('b5', { userId: 'u1', amount: 10, isAutoRedemption: true })
    insertBet('b6', { userId: 'u2', amount: 0, limitProb: 0.5 })
    expect(trades()).toEqual({ u1: 2 })
  })

  it('counts a limit order once it fills, and follows updates and deletes', () => {
    insertBet('order', { userId: 'u1', amount: 0, limitProb: 0.5 })
    expect(trades()).toEqual({})

    setBet('order', { userId: 'u1', amount: 5, limitProb: 0.5 })
    expect(trades()).toEqual({ u1: 1 })

    // A later fill or cancellation doesn't count again.
    setBet('order', { userId: 'u1', amount: 9, isCancelled: true })
    expect(trades()).toEqual({ u1: 1 })

    // Moving a bet to another User moves its count.
    setBet('order', { userId: 'u2', amount: 9 })
    expect(trades()).toEqual({ u1: 0, u2: 1 })

    db.exec(`delete from contract_bets where bet_id = 'order'`)
    expect(trades()).toEqual({ u1: 0, u2: 0 })
  })

  it("bumps a bet's updated_time when its data changes", () => {
    insertBet('b1', { userId: 'u1', amount: 10 })
    setBet('b1', { userId: 'u1', amount: 10, isFilled: true })
    const bumped = db
      .prepare(`select updated_time from contract_bets where bet_id = 'b1'`)
      .get()?.updated_time as number
    expect(bumped).toBeGreaterThan(Date.now() - 60_000)

    db.exec(
      `update contract_bets set data = '{"userId":"u1","amount":1}', updated_time = 7
       where bet_id = 'b1'`
    )
    expect(
      db
        .prepare(`select updated_time from contract_bets where bet_id = 'b1'`)
        .get()?.updated_time
    ).toBe(7)
  })

  it('keeps Topic member counts', () => {
    db.exec(`insert into groups (id, slug, name) values ('g1', 'g', 'G')`)
    db.exec(
      `insert into group_members (group_id, member_id) values ('g1', 'u1'), ('g1', 'u2')`
    )
    db.exec(`delete from group_members where member_id = 'u1'`)
    expect(
      db.prepare(`select total_members from groups where id = 'g1'`).get()
    ).toEqual({ total_members: 1 })
  })

  it("keeps each User's newest portfolio snapshot", () => {
    const snapshot = (ts: number, balance: number) =>
      db.exec(
        `insert into user_portfolio_history
           (user_id, ts, investment_value, balance, total_deposits)
         values ('u1', ${ts}, 0, ${balance}, 0)`
      )
    snapshot(200, 2)
    snapshot(100, 1)
    snapshot(300, 3)
    expect(
      db
        .prepare(
          `select ts, balance, last_calculated from user_portfolio_history_latest`
        )
        .all()
    ).toEqual([{ ts: 300, balance: 3, last_calculated: 300 }])
  })

  it('ranks Users within their league cohort', () => {
    db.exec(
      `insert into leagues (user_id, season, division, cohort, mana_earned) values
         ('u1', 1, 1, 'a', 5), ('u2', 1, 1, 'a', 9), ('u3', 1, 1, 'b', 1)`
    )
    expect(
      db
        .prepare(
          `select user_id, rank from user_league_info order by cohort, rank`
        )
        .all()
    ).toEqual([
      { user_id: 'u2', rank: 1 },
      { user_id: 'u1', rank: 2 },
      { user_id: 'u3', rank: 1 },
    ])
  })
})
