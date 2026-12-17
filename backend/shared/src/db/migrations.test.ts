import { describe, it, expect, beforeEach } from 'vitest'
import { readdirSync, readFileSync } from 'fs'
import { join, resolve } from 'path'

import { loadTestSqlite } from '../test/sqlite'

// The D1 migrations, applied in order to an in-memory SQLite, and the views
// and triggers of the hand-written ones exercised directly.

type SqliteDb = {
  exec(sql: string): void
  prepare(sql: string): {
    all(...params: unknown[]): Record<string, unknown>[]
    get(...params: unknown[]): Record<string, unknown> | undefined
  }
}
const sqliteModule = loadTestSqlite<SqliteDb>()
const describeSqlite = sqliteModule ? describe : describe.skip

const migrationsDir = resolve(__dirname, '../../../../migrations')

const migrationFiles = () =>
  readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort()

function applyMigrations(db: SqliteDb, files: string[]) {
  for (const file of files) {
    const sql = readFileSync(join(migrationsDir, file), 'utf8')
    for (const statement of sql.split('--> statement-breakpoint')) db.exec(statement)
  }
}

/** A database with the migrations applied, those before `before` only if given. */
function migratedDb(before?: string) {
  const db = new (sqliteModule as { DatabaseSync: new (p: string) => SqliteDb }).DatabaseSync(
    ':memory:'
  )
  applyMigrations(
    db,
    migrationFiles().filter((f) => !before || f < before)
  )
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
    db.exec(`update contract_bets set data = '${JSON.stringify(data)}' where bet_id = '${id}'`)
  const trades = () =>
    Object.fromEntries(
      db
        .prepare('select user_id, trades from user_stats order by user_id')
        .all()
        .map((r) => [r.user_id, r.trades])
    )

  it('backfills structured user attribution without rewriting comment text', () => {
    const migration = '0025_username_attribution.sql'
    const prior = migratedDb(migration)
    prior.exec(`
      insert into users (id, name, username, data)
        values ('u1', 'Former name', 'current_user', '{}');
      insert into contracts (id, data) values
        ('m1', '{"creatorId":"u1","creatorName":"Former name","creatorUsername":"previous_user"}'),
        ('m2', '{"creatorId":"missing","creatorName":"Former name","creatorUsername":"archived_user"}');
      insert into contract_comments (contract_id, comment_id, data) values
        ('m1', 'c1', '{"userId":"u1","userName":"Former name","createdTime":1,"text":"Former name wrote this"}'),
        ('m1', 'c2', '{"userId":"missing","userName":"Former name","createdTime":1}');
      insert into chart_annotations
        (id, contract_id, event_time, creator_id, creator_name, creator_username, creator_avatar_url)
        values (1, 'm1', 1, 'u1', 'Former name', 'previous_user', '');
    `)
    applyMigrations(prior, [migration])

    const jsonData = (table: string, order: string) =>
      prior
        .prepare(`select data from ${table} order by ${order}`)
        .all()
        .map(({ data }) => JSON.parse(String(data)))
    expect(jsonData('contracts', 'id')).toMatchObject([
      { creatorName: 'current_user', creatorUsername: 'current_user' },
      { creatorName: 'archived_user', creatorUsername: 'archived_user' },
    ])
    expect(jsonData('contract_comments', 'comment_id')).toMatchObject([
      {
        userName: 'current_user',
        userUsername: 'current_user',
        text: 'Former name wrote this',
      },
      { userName: 'Unknown user', userUsername: '' },
    ])
    expect(prior.prepare('select * from chart_annotations where id = 1').get()).toMatchObject({
      creator_name: 'current_user',
      creator_username: 'current_user',
    })
  })

  it('drops display names, keeping each username in the search index', () => {
    const migration = '0026_drop_users_name.sql'
    const prior = migratedDb(migration)
    prior.exec(`
      insert into users (id, name, username, data) values
        ('u1', 'Alice Smith', 'alice', '{"name":"Alice Smith","bio":"hi"}'),
        ('u2', 'Bob Jones', 'bob', '{}');
    `)
    // A User whose entry predates the rowid map (see 0007).
    prior.exec(`delete from users_fts_ids where user_id = 'u2'`)
    const rowidBefore = prior
      .prepare(`select fts_rowid from users_fts_ids where user_id = 'u1'`)
      .get()
    applyMigrations(prior, [migration])

    const columns = (table: string) =>
      prior
        .prepare(`select name from pragma_table_info('${table}')`)
        .all()
        .map((r) => r.name)
    expect(columns('users')).not.toContain('name')
    expect(columns('users_fts')).toEqual(['user_id', 'username'])
    expect(prior.prepare(`select id, data from users order by id`).all()).toEqual([
      { id: 'u1', data: '{"bio":"hi"}' },
      { id: 'u2', data: '{}' },
    ])
    expect(prior.prepare(`select fts_rowid from users_fts_ids where user_id = 'u1'`).get()).toEqual(
      rowidBefore
    )

    const matching = (query: string) =>
      prior
        .prepare(`select user_id from users_fts where users_fts match ?`)
        .all(query)
        .map((r) => r.user_id)
    expect(matching('smith')).toEqual([])
    expect(matching('alice')).toEqual(['u1'])
    expect(matching('bob')).toEqual(['u2'])
    prior.exec(`update users set username = 'carol' where id = 'u2'`)
    expect(matching('bob')).toEqual([])
    expect(matching('carol')).toEqual(['u2'])
    prior.exec(`insert into users (id, username, data) values ('u3', 'dan', '{}')`)
    expect(matching('dan')).toEqual(['u3'])
  })

  it('adds the delivery attempt timestamp without changing existing invitations', () => {
    const migration = migrationFiles().find((file) => file.startsWith('0022_'))!
    const prior = migratedDb(migration)
    prior.exec(`
      insert into invitations (id, email, starting_mana, role, last_sent_time)
      values ('i1', 'invitee@example.test', 123.5, 'mod', 2000)
    `)
    applyMigrations(prior, [migration])
    expect(prior.prepare('select * from invitations where id = ?').get('i1')).toMatchObject({
      email: 'invitee@example.test',
      starting_mana: 123.5,
      role: 'mod',
      last_sent_time: 2000,
      last_delivery_attempt_time: null,
    })
    expect(prior.prepare('pragma integrity_check').get()).toEqual({
      integrity_check: 'ok',
    })
  })

  it('adds the delivery retry deadline and preserves existing holds', () => {
    const migration = '0024_invitation_delivery_recovery.sql'
    const prior = migratedDb(migration)
    prior.exec(`
      insert into invitations
        (id, email, starting_mana, last_sent_time, last_delivery_attempt_time, delivery_attempt_token)
      values ('i1', 'invitee@example.test', 1000, 100, 200, 'held')
    `)
    applyMigrations(prior, [migration])
    expect(prior.prepare('select * from invitations where id = ?').get('i1')).toMatchObject({
      last_sent_time: 100,
      last_delivery_attempt_time: 200,
      delivery_attempt_token: 'held',
      delivery_retry_not_before_at: null,
    })
  })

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
    const bumped = db.prepare(`select updated_time from contract_bets where bet_id = 'b1'`).get()
      ?.updated_time as number
    expect(bumped).toBeGreaterThan(Date.now() - 60_000)

    db.exec(
      `update contract_bets set data = '{"userId":"u1","amount":1}', updated_time = 7
       where bet_id = 'b1'`
    )
    expect(
      db.prepare(`select updated_time from contract_bets where bet_id = 'b1'`).get()?.updated_time
    ).toBe(7)
  })

  it('keeps Topic member counts', () => {
    db.exec(`insert into groups (id, slug, name) values ('g1', 'g', 'G')`)
    db.exec(`insert into group_members (group_id, member_id) values ('g1', 'u1'), ('g1', 'u2')`)
    db.exec(`delete from group_members where member_id = 'u1'`)
    expect(db.prepare(`select total_members from groups where id = 'g1'`).get()).toEqual({
      total_members: 1,
    })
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
      db.prepare(`select ts, balance, last_calculated from user_portfolio_history_latest`).all()
    ).toEqual([{ ts: 300, balance: 3, last_calculated: 300 }])
  })

  it('ranks Users within their league cohort', () => {
    db.exec(
      `insert into leagues (user_id, season, division, cohort, mana_earned) values
         ('u1', 1, 1, 'a', 5), ('u2', 1, 1, 'a', 9), ('u3', 1, 1, 'b', 1)`
    )
    expect(
      db.prepare(`select user_id, rank from user_league_info order by cohort, rank`).all()
    ).toEqual([
      { user_id: 'u2', rank: 1 },
      { user_id: 'u1', rank: 2 },
      { user_id: 'u3', rank: 1 },
    ])
  })

  it("renames a Topic that shares another's slug, and its Markets follow", () => {
    const MIGRATION = '0008_unique_group_slug.sql'
    db = migratedDb(MIGRATION)
    db.exec(
      `insert into groups (id, slug, name, created_time) values
         ('aaaaaaaa-1', 'cats', 'Cats', 1),
         ('bbbbbbbb-2', 'cats', 'Cats!', 2),
         ('cccccccc-3', 'dogs', 'Dogs', 3),
         ('dddddddd-4', 'cats-62626262626262622d32-0', 'Occupied', 4),
         ('bbbbbbbb-5', 'cats', 'Cats?', 5)`
    )
    db.exec(
      `insert into contracts (id, data) values
         ('m1', '{"groupSlugs":["cats","dogs"]}'),
         ('m2', '{"groupSlugs":["cats"]}')`
    )
    db.exec(
      `insert into group_contracts (group_id, contract_id) values
         ('bbbbbbbb-2', 'm1'), ('cccccccc-3', 'm1'), ('aaaaaaaa-1', 'm2')`
    )
    applyMigrations(db, [MIGRATION])

    expect(db.prepare(`select id, slug from groups order by id`).all()).toEqual([
      { id: 'aaaaaaaa-1', slug: 'cats' },
      { id: 'bbbbbbbb-2', slug: 'cats-62626262626262622d32-1' },
      { id: 'bbbbbbbb-5', slug: 'cats-62626262626262622d35-0' },
      { id: 'cccccccc-3', slug: 'dogs' },
      { id: 'dddddddd-4', slug: 'cats-62626262626262622d32-0' },
    ])
    const slugsOf = (id: string) =>
      JSON.parse(
        String(
          db.prepare(`select data ->> '$.groupSlugs' as s from contracts where id = ?`).get(id)?.s
        )
      )
    expect(slugsOf('m1').sort()).toEqual(['cats-62626262626262622d32-1', 'dogs'])
    expect(slugsOf('m2')).toEqual(['cats'])
    expect(() =>
      db.exec(`insert into groups (id, slug, name) values ('eeeeeeee-4', 'dogs', 'Dogs 2')`)
    ).toThrow(/UNIQUE/)
  })

  it('keeps existing Topic slugs when only the follow-up migrations are pending', () => {
    const firstFollowup = '0010_bounty_runs.sql'
    db = migratedDb(firstFollowup)
    db.exec(`insert into groups (id, slug, name) values
      ('old-topic', 'cats-bbbbbbbb', 'Cats')`)
    applyMigrations(
      db,
      migrationFiles().filter((file) => file >= firstFollowup)
    )
    expect(db.prepare('select slug from groups where id = ?').get('old-topic')).toEqual({
      slug: 'cats-bbbbbbbb',
    })
  })

  it('indexes stale digest claims without publishing league standings', () => {
    const migration = '0014_movement_digest_claim_index.sql'
    db = migratedDb(migration)
    db.exec(`insert into leagues_season_end_times (season, end_time, status)
      values (1, 1000, 'processing');
      insert into leagues (user_id, season, division, cohort)
      values ('ann', 1, 1, 'c')`)

    applyMigrations(db, [migration])
    // As where an earlier 0014 had made the index already.
    expect(() => applyMigrations(db, [migration])).not.toThrow()

    expect(
      db
        .prepare(`pragma index_info('movement_digests_state_sending_at')`)
        .all()
        .map((column) => column.name)
    ).toEqual(['state', 'sending_at'])
    expect(db.prepare('select standings_published_at from leagues_season_end_times').get()).toEqual(
      { standings_published_at: null }
    )
    expect(db.prepare('select rank_snapshot from leagues').get()).toEqual({
      rank_snapshot: null,
    })
  })

  it('adds the digest outcome timestamp without changing existing claims', () => {
    const migration = '0016_movement_digest_delivery_outcome.sql'
    db = migratedDb(migration)
    db.exec(`insert into movement_digests
       (id, day, user_id, email_job, movement_ids, state, sending_at) values
       ('previously-sent', '2026-12-06', 'ann', 'null', '[]', 'sent', 1000),
       ('still-sending', '2026-12-07', 'ann', '{}', '[]', 'sending', 2000)`)

    applyMigrations(db, [migration])

    expect(
      db
        .prepare('select state, sending_at, delivery_outcome_at from movement_digests order by day')
        .all()
    ).toEqual([
      { state: 'sent', sending_at: 1000, delivery_outcome_at: null },
      { state: 'sending', sending_at: 2000, delivery_outcome_at: null },
    ])
  })

  it('backfills digest priority and advances it only for newer delivery outcomes', () => {
    const migration = '0017_movement_digest_delivery_progress.sql'
    db = migratedDb(migration)
    db.exec(`
      insert into private_users (id, data) values ('ann', '{}'), ('bob', '{}');
      insert into movement_digests
        (id, day, user_id, email_job, movement_ids, state, sending_at, delivery_outcome_at)
      values
        ('sent', '2026-12-03', 'ann', 'null', '[]', 'sent', 1000, 3000),
        ('legacy', '2026-12-04', 'ann', 'null', '[]', 'uncertain', 2000, null),
        ('expired', '2026-12-05', 'ann', '{}', '[]', 'sending', 4000, null),
        ('older', '2026-12-06', 'ann', '{}', '[]', 'sending', 3500, null),
        ('failed', '2026-12-07', 'bob', 'null', '[]', 'failed', 5000, null)
    `)
    applyMigrations(db, [migration])

    const outcomes = () =>
      db.prepare('select id, last_movement_digest_outcome_at from private_users order by id').all()
    expect(outcomes()).toEqual([
      { id: 'ann', last_movement_digest_outcome_at: 3000 },
      { id: 'bob', last_movement_digest_outcome_at: null },
    ])
    db.exec("update movement_digests set state = 'uncertain' where id = 'expired'")
    db.exec(
      "update movement_digests set state = 'sent', delivery_outcome_at = 3900 where id = 'older'"
    )
    expect(outcomes()).toEqual([
      { id: 'ann', last_movement_digest_outcome_at: 4000 },
      { id: 'bob', last_movement_digest_outcome_at: null },
    ])
  })

  describe('full-text search', () => {
    const setContract = (id: string, data: Record<string, unknown>) =>
      db
        .prepare(
          `insert into contracts (id, data) values (?, ?)
           on conflict (id) do update set data = excluded.data`
        )
        .all(id, JSON.stringify(data))
    const matching = (table: string, idColumn: string, query: string) =>
      db
        .prepare(`select ${idColumn} as id from ${table} where ${table} match ? order by rank`)
        .all(query)
        .map((r) => r.id)
    // Rules are plain text, a line per point (ADR 0008).
    const description = 'Resolves by the central bank\n- Mortgages excluded'

    it("indexes a Market's question, stemmed, and its description with its creator", () => {
      setContract('m1', {
        question: 'Will the Fed cut rates?',
        creatorName: 'Alice Smith',
        description,
      })
      setContract('m2', { question: 'Who wins?', description: 'Plain rates' })

      expect(matching('contracts_fts', 'contract_id', 'question : rate')).toEqual(['m1'])
      expect(matching('contracts_fts', 'contract_id', 'description : mortgage')).toEqual(['m1'])
      expect(matching('contracts_fts', 'contract_id', 'description : alice')).toEqual(['m1'])
      expect(matching('contracts_fts', 'contract_id', 'description : plain')).toEqual(['m2'])
      expect(matching('contracts_fts', 'contract_id', '"cu"*')).toEqual(['m1'])
    })

    it('follows edits and deletes, but not trades', () => {
      setContract('m1', { question: 'Old words', prob: 0.5 })
      const entry = () => db.prepare(`select rowid, question from contracts_fts`).all()
      const before = entry()
      setContract('m1', { question: 'Old words', prob: 0.7 })
      // A trade changes only the probability: the entry isn't rewritten.
      expect(entry()).toEqual(before)

      setContract('m1', { question: 'New words', prob: 0.7 })
      expect(matching('contracts_fts', 'contract_id', 'old')).toEqual([])
      expect(matching('contracts_fts', 'contract_id', 'new')).toEqual(['m1'])

      db.exec(`delete from contracts where id = 'm1'`)
      expect(entry()).toEqual([])
    })

    it('indexes answers and Users', () => {
      db.exec(`insert into answers (id, contract_id, text) values ('a1', 'm1', 'Running mate')`)
      expect(matching('answers_fts', 'contract_id', 'run')).toEqual(['m1'])
      db.exec(`update answers set text = 'Vice president' where id = 'a1'`)
      expect(matching('answers_fts', 'answer_id', 'run')).toEqual([])
      expect(matching('answers_fts', 'answer_id', 'vice')).toEqual(['a1'])

      db.exec(
        `insert into users (id, username, data) values
           ('u1', 'zoë_adams', '{}'), ('u2', 'bobby', '{}')`
      )
      // Diacritics fold, and usernames aren't stemmed.
      expect(matching('users_fts', 'user_id', 'zoe')).toEqual(['u1'])
      expect(matching('users_fts', 'user_id', '"bob"*')).toEqual(['u2'])
      db.exec(`update users set username = 'ann' where id = 'u1'`)
      expect(matching('users_fts', 'user_id', 'zoe')).toEqual([])
      expect(matching('users_fts', 'user_id', 'username : ann')).toEqual(['u1'])
      db.exec(`delete from users where id = 'u2'`)
      expect(matching('users_fts', 'user_id', 'bob')).toEqual([])
    })

    it('finds an entry by its rowid, through the map', () => {
      setContract('m1', { question: 'First words' })
      expect(db.prepare(`select contract_id from contracts_fts_ids`).all()).toEqual([
        { contract_id: 'm1' },
      ])
      const plan = db
        .prepare(
          `explain query plan delete from contracts_fts where rowid =
             (select fts_rowid from contracts_fts_ids where contract_id = 'm1')`
        )
        .all()
        .map((r) => r.detail)
      // A lookup by rowid (`0:=`), not a scan of every entry (`0:`).
      expect(plan[0]).toBe('SCAN contracts_fts VIRTUAL TABLE INDEX 0:=')

      db.exec(`delete from contracts where id = 'm1'`)
      expect(db.prepare(`select * from contracts_fts_ids`).all()).toEqual([])
    })

    it('maps the entries made before the map', () => {
      const MAP = '0007_fts_rowids.sql'
      db = migratedDb(MAP)
      setContract('m1', { question: 'Old words' })
      db.exec(`insert into answers (id, contract_id, text) values ('a1', 'm1', 'Running')`)
      db.exec(`insert into users (id, name, username, data) values ('u1', 'Zoë', 'zoe', '{}')`)
      // A duplicate entry, which the migration drops.
      db.exec(`insert into contracts_fts (contract_id, question) values ('m1', 'Old words')`)
      applyMigrations(db, [MAP])

      setContract('m1', { question: 'New words' })
      db.exec(`update answers set text = 'Walking' where id = 'a1'`)
      db.exec(`update users set name = 'Ann' where id = 'u1'`)
      setContract('m2', { question: 'Other words' })

      const all = (table: string, idColumn: string) =>
        db
          .prepare(`select ${idColumn} as id from ${table} order by rowid`)
          .all()
          .map((r) => r.id)
      expect(all('contracts_fts', 'contract_id')).toEqual(['m1', 'm2'])
      expect(matching('contracts_fts', 'contract_id', 'old')).toEqual([])
      expect(matching('contracts_fts', 'contract_id', 'new')).toEqual(['m1'])
      expect(all('answers_fts', 'answer_id')).toEqual(['a1'])
      expect(matching('answers_fts', 'answer_id', 'walk')).toEqual(['a1'])
      expect(all('users_fts', 'user_id')).toEqual(['u1'])
      expect(matching('users_fts', 'user_id', 'ann')).toEqual(['u1'])
    })
  })
})

describeSqlite('the plain-text migration (ADR 0008)', () => {
  const file = migrationFiles().find((f) => f.endsWith('_plain_text_content.sql'))!
  let db: SqliteDb
  beforeEach(() => {
    db = migratedDb(file)
  })
  const migrate = () => applyMigrations(db, [file])
  const insert = (sql: string, ...params: unknown[]) => db.prepare(sql).all(...params)
  const one = (sql: string) => db.prepare(sql).get()!

  const p = (...content: object[]) => ({ type: 'paragraph', content })
  const t = (text: string, marks?: object[]) => ({ type: 'text', text, ...(marks && { marks }) })
  const doc = (...content: object[]) => ({ type: 'doc', content })
  const link = (href: string) => [{ type: 'link', attrs: { href } }]

  it('writes each node the way a Member would have typed it', () => {
    const rules = doc(
      { type: 'heading', attrs: { level: 2 }, content: [t('Rules')] },
      p(t('Resolves YES at '), t('the airport', link('https://wx.example/a')), t('.')),
      p(t('https://example.com/same', link('https://example.com/same'))),
      p(),
      p(
        t('Line one'),
        { type: 'hardBreak' },
        t('line two, '),
        { type: 'mention', attrs: { id: 'u1', label: 'alice' } },
        t(' and '),
        { type: 'contract-mention', attrs: { id: 'c1', label: '/bob/other' } }
      ),
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [p(t('first'))] },
          { type: 'listItem', content: [p(t('second')), p(t('more'))] },
        ],
      },
      {
        type: 'orderedList',
        attrs: { start: 3 },
        content: [
          { type: 'listItem', content: [p(t('three'))] },
          { type: 'listItem', content: [p(t('four'))] },
        ],
      },
      { type: 'image', attrs: { src: '/media/abc123', alt: 'chart' } },
      { type: 'iframe', attrs: { src: 'https://www.youtube.com/embed/dQw4w9WgXcQ' } },
      { type: 'linkPreview', attrs: { url: 'https://news.example/story' } },
      { type: 'tiptapTweet', attrs: { tweetId: '123' } },
      { type: 'gridCardsComponent', attrs: { contractIds: '["a"]' } },
      { type: 'blockquote', content: [p(t('quoted'))] },
      { type: 'codeBlock', content: [t('x = 1')] },
      { type: 'horizontalRule' },
      p({ type: 'spoiler', content: [t('secret')] })
    )
    insert(
      `insert into contracts (id, data) values ('m1', ?)`,
      JSON.stringify({ description: rules })
    )
    insert(
      `insert into contracts (id, data) values ('m2', ?), ('m3', ?)`,
      JSON.stringify({ description: 'already plain' }),
      JSON.stringify({ description: doc(p()) })
    )
    migrate()

    const descriptions = db
      .prepare(`select id, data ->> 'description' as d from contracts order by id`)
      .all()
      .map((r) => r.d)
    expect(descriptions).toEqual([
      [
        'Rules',
        'Resolves YES at the airport (https://wx.example/a).',
        'https://example.com/same',
        '',
        'Line one',
        'line two, @alice and /bob/other',
        '- first',
        '- second',
        'more',
        '3. three',
        '4. four',
        '/media/abc123',
        'https://www.youtube.com/embed/dQw4w9WgXcQ',
        'https://news.example/story',
        'https://x.com/i/status/123',
        'quoted',
        'x = 1',
        '---',
        'secret',
      ].join('\n'),
      'already plain',
      '',
    ])
    // The rules are found by their new words.
    expect(
      db
        .prepare(`select contract_id as id from contracts_fts where contracts_fts match 'airport'`)
        .all()
    ).toEqual([{ id: 'm1' }])
    expect(
      db.prepare(`select name from sqlite_master where name = '_plain_text_docs'`).all()
    ).toEqual([])
  })

  it('converts comments, edits, drafts, Topic abouts and reviews', () => {
    const body = JSON.stringify(doc(p(t('Hello'))))
    const comment = (id: string, content: unknown) =>
      JSON.stringify({ id, userId: 'u1', createdTime: 1, content })
    insert(
      `insert into contract_comments (contract_id, comment_id, data) values
         ('m1', 'c1', ?), ('m1', 'c2', ?)`,
      comment('c1', JSON.parse(body)),
      JSON.stringify({ id: 'c2', userId: 'u1', createdTime: 2, text: 'From before content' })
    )
    insert(
      `insert into contract_comment_edits (contract_id, comment_id, editor_id, data)
       values ('m1', 'c1', 'u1', ?)`,
      comment('c1', JSON.parse(body))
    )
    insert(
      `insert into contract_edits (contract_id, editor_id, data) values ('m1', 'u1', ?)`,
      JSON.stringify({ description: JSON.parse(body) })
    )
    insert(
      `insert into market_drafts (user_id, data) values ('u1', ?)`,
      JSON.stringify({ question: 'Q?', description: JSON.parse(body) })
    )
    insert(
      `insert into groups (id, slug, name, about) values
         ('g1', 'g1', 'One', ?), ('g2', 'g2', 'Two', 'Typed straight in'), ('g3', 'g3', 'Three', null)`,
      body
    )
    insert(
      `insert into reviews (reviewer_id, market_id, vendor_id, rating, content)
       values ('u1', 'm1', 'u2', 5, ?)`,
      body
    )
    migrate()

    expect(
      db
        .prepare(
          `select comment_id as id, data ->> 'content' as content, data ->> 'text' as text
           from contract_comments order by comment_id`
        )
        .all()
    ).toEqual([
      { id: 'c1', content: 'Hello', text: null },
      { id: 'c2', content: 'From before content', text: null },
    ])
    expect(one(`select data ->> 'content' as v from contract_comment_edits`).v).toBe('Hello')
    expect(one(`select data ->> 'description' as v from contract_edits`).v).toBe('Hello')
    expect(one(`select data ->> 'description' as v from market_drafts`).v).toBe('Hello')
    // JSON columns hold JSON strings.
    expect(db.prepare(`select about from groups order by id`).all()).toEqual([
      { about: '"Hello"' },
      { about: '"Typed straight in"' },
      { about: null },
    ])
    expect(one(`select content from reviews`).content).toBe('"Hello"')
  })
})
