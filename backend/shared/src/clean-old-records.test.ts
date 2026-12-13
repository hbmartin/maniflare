import { describe, it, expect, beforeEach } from 'vitest'

import { instanceDateString } from 'common/instance-timezone'
import { DAY_MS } from 'common/util/time'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { deleteFinishedRecords } from '../../scheduler/src/jobs/clean-old-notifications'

const describeSqlite = sqliteAvailable ? describe : describe.skip

// The nightly cleanup of the records that make a bounty run or a digest
// happen once.
describeSqlite('deleteFinishedRecords', () => {
  let t: TestDatabase
  const now = Date.parse('2026-07-15T20:00:00Z')

  beforeEach(() => {
    t = testDatabase()
  })

  const run = (id: string, daysAgo: number, txnIds: (string | null)[]) => {
    t.insert('bounty_runs', { id, started_at: now - daysAgo * DAY_MS })
    txnIds.forEach((txn_id, i) =>
      t.insert('scheduled_bounty_awards', {
        run_id: id,
        contract_id: 'q',
        comment_id: `c${i}`,
        from_user_id: 'creator',
        to_user_id: `fan${i}`,
        amount: 10,
        txn_id,
      })
    )
  }
  const digest = (id: string, daysAgo: number, state: string) =>
    t.insert('movement_digests', {
      id,
      day: instanceDateString(new Date(now - daysAgo * DAY_MS)),
      user_id: id,
      email_job: {},
      movement_ids: [],
      state,
    })

  it('deletes expired email claims and keeps active claims', async () => {
    t.insert('queued_email_deliveries', [
      { id: 'expired', claim_token: 'claim', expires_at: now },
      { id: 'active', claim_token: 'claim', expires_at: now + DAY_MS },
    ])
    await t.run(() => deleteFinishedRecords(t.db, now))
    expect(t.query('select id from queued_email_deliveries')).toEqual([
      { id: 'active' },
    ])
  })

  it('deletes old paid bounty runs and finished digests, and keeps the rest', async () => {
    run('old-paid', 8, ['t1', 't2'])
    run('old-empty', 8, [])
    run('old-unpaid', 8, ['t3', null])
    run('recent', 1, ['t4'])
    digest('old-sent', 8, 'sent')
    digest('old-failed', 8, 'failed')
    digest('old-pending', 8, 'pending')
    digest('recent-sent', 1, 'sent')

    await t.run(() => deleteFinishedRecords(t.db, now))

    expect(t.query('select id from bounty_runs order by id')).toEqual([
      { id: 'old-unpaid' },
      { id: 'recent' },
    ])
    expect(
      t.query(
        'select run_id, txn_id from scheduled_bounty_awards order by run_id, txn_id'
      )
    ).toEqual([
      { run_id: 'old-unpaid', txn_id: null },
      { run_id: 'old-unpaid', txn_id: 't3' },
      { run_id: 'recent', txn_id: 't4' },
    ])
    expect(t.query('select id from movement_digests order by id')).toEqual([
      { id: 'old-pending' },
      { id: 'recent-sent' },
    ])
  })
})
