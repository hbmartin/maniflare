import { describe, expect, it } from 'vitest'

import { backfillBalanceHistorySlice } from 'shared/balance-history'
import { rankClubMembers } from 'shared/club-leaderboard'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'

const test = sqliteAvailable ? describe : describe.skip
const hour = 60 * 60 * 1000
const cutoff = Date.parse('2024-01-01T00:00:00Z')

test('Balance history', () => {
  const setup = () => {
    const t = testDatabase({ captureBalances: true })
    const member = (id: string, balance = 1000) =>
      t.insert('users', { id, username: id, data: '{}', created_time: cutoff - 10 * hour, balance })
    const txn = (
      id: string,
      amount: number,
      time: number,
      data: object = {},
      category = 'QUEST_REWARD',
      to_id = 'member'
    ) => ({
      id,
      amount,
      data,
      category,
      created_time: time,
      from_type: 'BANK',
      from_id: 'bank',
      to_type: 'USER',
      to_id,
    })
    const startCapture = () =>
      t.db.none('update balance_history_state set cutover_at = $1, last_time = $1 where id = 1', [
        cutoff,
      ])
    const observations = () =>
      t.query('select user_id, balance, effective_time from member_balance_history order by id')
    return { ...t, txn, member, startCapture, observations }
  }

  it('captures final Balances in the same batch and rolls them back on failure', async () => {
    const t = setup()
    t.member('member')
    await t.startCapture()
    await t.db.tx(async (tx) => {
      await tx.none("update users set balance = balance + 200 where id = 'member'")
      await tx.none("update users set balance = balance - 50 where id = 'member'")
    })
    const committed = t.observations()
    expect(committed.map((row) => row.balance)).toEqual([1000, 1150])
    expect(Number(committed[1].effective_time)).toBeGreaterThan(cutoff)

    await expect(
      t.db.tx(async (tx) => {
        await tx.none("update users set balance = balance + 20 where id = 'member'")
        tx.assert('select 1')
      })
    ).rejects.toThrow()
    expect(t.observations()).toEqual(committed)
    expect(t.query("select balance from users where id = 'member'")).toEqual([{ balance: 1150 }])
  })

  it('records a new Member and a later known value without filling an untracked interval', async () => {
    const t = setup()
    await t.startCapture()
    await t.db.none(
      "insert into users(id, username, data, balance) values ('new', 'new', '{}', 100)"
    )
    t.sqlite.exec("update users set balance = 120 where id = 'new'")
    await t.db.none("update users set balance = 130 where id = 'new'")
    const rows = t.observations()
    expect(rows.map((row) => row.balance)).toEqual([100, null, 130])
    expect(
      rows.every((row, i) => !i || Number(row.effective_time) >= Number(rows[i - 1].effective_time))
    ).toBe(true)
  })

  it('uses the latest observation at an inclusive cutoff when two writes share a millisecond', async () => {
    const t = setup()
    t.member('member')
    await t.startCapture()
    const time = Date.now() + hour
    t.sqlite.exec(`update balance_history_state set last_time = ${time} where id = 1`)
    await t.db.none("update users set balance = 1100 where id = 'member'")
    await t.db.none("update users set balance = 1200 where id = 'member'")
    expect(
      t
        .observations()
        .slice(1)
        .map((row) => row.effective_time)
    ).toEqual([time, time])
    const score = async (since: number) =>
      (await rankClubMembers(t.db, { kind: 'total-gain', since, now: time + hour })).entries[0]
        .score
    expect(await score(time - 1)).toBe(200)
    expect(await score(time)).toBe(0)
  })

  it('resumes a long frozen replay without counting a backdated write twice', async () => {
    const t = setup()
    t.member('member', 1000)
    t.insert(
      'txns',
      Array.from({ length: 300 }, (_, i) =>
        t.txn(`old-${String(i).padStart(3, '0')}`, 1, cutoff - 2 * hour)
      )
    )
    t.insert('txns', t.txn('signup', 700, cutoff - 3 * hour, {}, 'SIGNUP_BONUS'))
    await t.startCapture()
    expect(await backfillBalanceHistorySlice(t.db)).toBe(false)
    await t.db.tx(async (tx) => {
      await tx.none("update users set balance = 1025 where id = 'member'")
      await tx.none(
        `insert into txns (id, created_time, from_id, from_type, to_id, to_type, amount, category, data)
        values ('late', $1, 'bank', 'BANK', 'member', 'USER', 25, 'QUEST_REWARD', '{}')`,
        [cutoff - 3 * hour]
      )
    })

    const board = (since: number) =>
      rankClubMembers(t.db, { kind: 'total-gain', since, now: cutoff + hour })
    expect((await board(cutoff - hour)).entries[0].score).toBeNull()
    while (!(await backfillBalanceHistorySlice(t.db))) {
      /* resume from the committed cursor */
    }
    expect((await board(cutoff - hour)).entries[0].score).toBe(25)
    expect((await board(cutoff)).entries[0].score).toBe(25)
    expect(
      t.query(`select count(*) as n from member_balance_history where effective_time < ${cutoff}`)
    ).toEqual([{ n: 302 }])
    t.calls.length = 0
    await board(cutoff - hour)
    const sql = t.calls.flat()
    expect(sql.filter((q) => q.includes('from txns'))).toEqual([
      expect.stringContaining("category = 'SIGNUP_BONUS'"),
    ])
    const standings = sql.find((q) => q.includes('order by obs.effective_time desc'))!
    expect(
      t.query<{ detail: string }>(`explain query plan ${standings}`).map((plan) => plan.detail)
    ).toContainEqual(expect.stringContaining('member_balance_history_user_time'))
  })

  it('withholds a legacy reversal interval and accepts dated compensating entries', async () => {
    const t = setup()
    t.member('member')
    t.member('modern')
    t.insert('txns', [
      t.txn('signup', 1000, cutoff - 6 * hour, {}, 'SIGNUP_BONUS'),
      t.txn('signup-modern', 1000, cutoff - 6 * hour, {}, 'SIGNUP_BONUS', 'modern'),
      t.txn(
        'reverted',
        100,
        cutoff - 4 * hour,
        { data: { reverted: true } },
        'CONTRACT_RESOLUTION_PAYOUT'
      ),
      {
        ...t.txn('payout', 100, cutoff - 4 * hour, {}, 'CONTRACT_RESOLUTION_PAYOUT', 'modern'),
        from_type: 'CONTRACT',
        from_id: 'market',
      },
      {
        ...t.txn(
          'undo',
          100,
          cutoff - 2 * hour,
          { data: { revertsTxnId: 'payout' } },
          'CONTRACT_UNDO_RESOLUTION_PAYOUT',
          'market'
        ),
        from_type: 'USER',
        from_id: 'modern',
        to_type: 'CONTRACT',
      },
    ])
    await t.startCapture()
    while (!(await backfillBalanceHistorySlice(t.db))) {
      /* resume from the committed cursor */
    }
    const scores = async (since: number) =>
      Object.fromEntries(
        (
          await rankClubMembers(t.db, { kind: 'total-gain', since, now: cutoff + hour })
        ).entries.map((e) => [e.userId, e.score])
      )
    expect(await scores(cutoff - 5 * hour)).toEqual({ member: 0, modern: 0 })
    expect(await scores(cutoff - 3 * hour)).toEqual({ member: null, modern: -100 })
    expect(await scores(cutoff - hour)).toEqual({ member: null, modern: 0 })
    expect(await scores(cutoff)).toEqual({ member: 0, modern: 0 })
  })

  it('stamps a backdated first fill and its Balance observation together', async () => {
    const t = setup()
    t.member('member')
    t.insert('contract_bets', {
      bet_id: 'limit',
      contract_id: 'm',
      created_time: cutoff - hour,
      data: { userId: 'member', amount: 0 },
    })
    await t.startCapture()
    await t.db.tx(async (tx) => {
      await tx.none(
        "update contract_bets set data = json_set(data, '$.amount', 10) where bet_id = 'limit'"
      )
      await tx.none("update users set balance = 990 where id = 'member'")
    })
    const [fill] = t.query(
      "select effective_time from balance_history_fence where source = 3 and source_id = 'limit'"
    )
    expect(fill.effective_time).toBe(t.observations()[1].effective_time)
    expect(Number(fill.effective_time)).toBeGreaterThan(cutoff)
    expect(
      (await rankClubMembers(t.db, { kind: 'total-gain', since: cutoff, now: cutoff + hour }))
        .entries[0].score
    ).toBe(-10)
  })
})
