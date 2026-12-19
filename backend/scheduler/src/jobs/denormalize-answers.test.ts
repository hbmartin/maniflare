import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/websockets/helpers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/websockets/helpers')>()),
  broadcastUpdatedContract: vi.fn(),
}))

import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, type TestDatabase } from 'shared/test/d1'
import { getContract } from 'shared/utils'
import { broadcastUpdatedContract } from 'shared/websockets/helpers'
import { denormalizeAnswers } from './denormalize-answers'

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('denormalizing answers', () => {
  let t: TestDatabase

  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    t.insert('contracts', {
      id: 'market',
      data: {
        id: 'market',
        slug: 'market',
        creatorId: 'creator',
        visibility: 'public',
        mechanism: 'cpmm-multi-1',
        outcomeType: 'MULTIPLE_CHOICE',
        lastUpdatedTime: Date.now(),
        answers: [],
      },
    })
    t.insert('answers', {
      id: 'A',
      contract_id: 'market',
      index: 0,
      text: 'A',
      user_id: 'creator',
      pool_yes: 100,
      pool_no: 100,
      p: 0.5,
      prob: 0.5,
    })
  })

  // A copy read apart from any trade or resolution, which a page that took
  // it whole could hold over newer prices or an edit.
  it('refreshes the copy of the answers search shows, and tells no page of it', async () => {
    await t.run(() => denormalizeAnswers())
    const market = await getContract(t.db, 'market')
    expect(market && 'answers' in market && market.answers.map((a) => a.id)).toEqual(['A'])
    expect(t.query(`select json_extract(data, '$.answers[0].id') as id from contracts`)).toEqual([
      { id: 'A' },
    ])
    expect(broadcastUpdatedContract).not.toHaveBeenCalled()
  })

  // A page that holds a market from a list takes its answers' broadcasts only
  // from after the copy it holds (Contract.answersRevision).
  it('stores the revision it read the copy at, and never an older copy over a newer one', async () => {
    const copy = () =>
      t.query(
        `select json_extract(data, '$.answersCopyRevision') as revision,
          json_extract(data, '$.answers[0].prob') as prob from contracts`
      )
    t.query(`update contracts set revision = 5`)
    await t.run(() => denormalizeAnswers())
    expect(copy()).toEqual([{ revision: 5, prob: 0.5 }])

    // A run that read the market before a later one wrote its copy.
    t.query(`update contracts set data = json_set(data, '$.answersCopyRevision', 7)`)
    t.query(`update answers set prob = 0.8`)
    await t.run(() => denormalizeAnswers())
    expect(copy()).toEqual([{ revision: 7, prob: 0.5 }])
  })

  const queue = () => t.query(`select contract_id from answers_copy_queue`)
  const copiedProb = () =>
    t.query(`select json_extract(data, '$.answers[0].prob') as prob from contracts`)[0].prob

  // An answer resolved or edited on a quiet market leaves its update time as
  // it was, or sets it back to its close: the job copies what was written to
  // its answers, whenever.
  it('copies a market whose answers were written, however long ago, and then leaves it', async () => {
    t.query(`update contracts set data = json_set(data, '$.lastUpdatedTime', 0)`)
    await t.run(() => denormalizeAnswers())
    expect(queue()).toEqual([])

    t.query(`update answers set prob = 1, resolution = 'YES'`)
    expect(queue()).toEqual([{ contract_id: 'market' }])
    await t.run(() => denormalizeAnswers())
    expect(copiedProb()).toBe(1)
    expect(queue()).toEqual([])

    // Nothing written since: the next run leaves the copy alone.
    t.query(`update contracts set data = json_set(data, '$.answers[0].prob', 0.3)`)
    await t.run(() => denormalizeAnswers())
    expect(copiedProb()).toBe(0.3)
  })

  it('keeps a market queued when its answers are written after the job read them', async () => {
    const db = t.db
    const writeDuringRun = {
      ...db,
      map: db.map.bind(db),
      runStatements: db.runStatements.bind(db),
      multi: async (...args: Parameters<typeof db.multi>) => {
        const read = await db.multi(...args)
        await db.none(`update answers set prob = 0.8`)
        return read
      },
    }
    vi.mocked(createSupabaseDirectClient).mockReturnValue(writeDuringRun as typeof db)
    await t.run(() => denormalizeAnswers())
    // The copy of what it read, and the market still queued for the rest.
    expect(copiedProb()).toBe(0.5)
    expect(queue()).toEqual([{ contract_id: 'market' }])

    vi.mocked(createSupabaseDirectClient).mockReturnValue(db)
    await t.run(() => denormalizeAnswers())
    expect(copiedProb()).toBe(0.8)
    expect(queue()).toEqual([])
  })

  it('copies a market whose last answer was deleted', async () => {
    await t.run(() => denormalizeAnswers())
    t.query(`delete from answers`)
    await t.run(() => denormalizeAnswers())
    expect(t.query(`select data ->> '$.answers' as answers from contracts`)).toEqual([
      { answers: '[]' },
    ])
    expect(queue()).toEqual([])
  })

  it('takes a market without a copy of answers off the queue, writing nothing', async () => {
    t.insert('contracts', {
      id: 'binary',
      data: { id: 'binary', slug: 'binary', creatorId: 'creator', mechanism: 'cpmm-1' },
    })
    t.insert('answers', { id: 'B', contract_id: 'binary', index: 0, text: 'B' })
    await t.run(() => denormalizeAnswers())
    expect(queue()).toEqual([])
    expect(
      t.query(`select data ->> '$.answers' as answers from contracts where id = 'binary'`)
    ).toEqual([{ answers: null }])
  })
})
