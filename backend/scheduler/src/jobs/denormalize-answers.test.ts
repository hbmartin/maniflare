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
})
