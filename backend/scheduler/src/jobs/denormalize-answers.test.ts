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
          json_array_length(data, '$.answers') as answers,
          json_extract(data, '$.answers[0].prob') as prob from contracts`
      )
    t.query(`update contracts set revision = 5`)
    await t.run(() => denormalizeAnswers())
    expect(copy()).toEqual([{ revision: 5, answers: 1, prob: 0.5 }])

    // A run that read the market before a later one wrote its copy.
    t.query(`update contracts set data = json_set(data, '$.answersCopyRevision', 7)`)
    t.query(`update answers set prob = 0.8`)
    await t.run(() => denormalizeAnswers())
    expect(copy()).toEqual([{ revision: 7, answers: 1, prob: 0.5 }])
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
    // Failed in earlier runs: written now, it no longer comes last.
    t.query(`update answers_copy_queue set failures = 3`)
    await t.run(() => denormalizeAnswers())
    // The copy of what it read, and the market still queued for the rest.
    expect(copiedProb()).toBe(0.5)
    expect(queued()).toEqual([{ contract_id: 'market', failures: 0 }])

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

  const seedChoice = (id: string, answers: { id: string; text: string }[]) => {
    t.insert('contracts', {
      id,
      data: { id, slug: id, creatorId: 'creator', mechanism: 'cpmm-multi-1', answers: [] },
    })
    if (answers.length)
      t.insert(
        'answers',
        answers.map((a, index) => ({ ...a, contract_id: id, index, prob: 0.5, p: 0.5 }))
      )
  }
  const copiedIds = (id: string) =>
    t
      .query<{ id: string }>(
        `select a.value ->> '$.id' as id from contracts, json_each(data, '$.answers') a
         where contracts.id = '${id}' order by a.key`
      )
      .map((r) => r.id)
  const queued = () =>
    t.query(`select contract_id, failures from answers_copy_queue order by contract_id`)

  // D1 takes a statement of at most 100,000 bytes (shared/test/d1).
  it("copies a market whose answers outgrow one statement's length", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `long-${String(i).padStart(3, '0')}`)
    seedChoice(
      'long',
      ids.map((id) => ({ id, text: `${id} ${'x'.repeat(1000)}` }))
    )
    await t.run(() => denormalizeAnswers())
    expect(copiedIds('long')).toEqual(ids)
    expect(queue()).toEqual([])
  })

  // One market's copy failing, as one too long for D1 or a write D1 refuses,
  // leaves the others' to be written, in its chunk and after it, and comes
  // after them in the next run.
  // One market's copy failing, as one too long for D1, a write D1 refuses or
  // a read that fails, leaves the others' to be written, in its chunk and
  // after it. It comes after them in the next run, and the run fails, so the
  // scheduler records it.
  it("writes other markets' copies when one market's fails, and takes it last", async () => {
    const logged = vi.mocked(console.log)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    seedChoice('a-huge', [])
    t.sqlite
      .prepare(
        `insert into answers (id, contract_id, "index", text, prob, p)
         values ('huge', 'a-huge', 0, ?, 0.5, 0.5)`
      )
      .all('x'.repeat(150_000))
    seedChoice('a-refused', [{ id: 'refused', text: 'refused' }])
    t.sqlite.exec(
      `create trigger refuse before update on contracts when new.id = 'a-refused'
       begin select raise(abort, 'refused'); end`
    )
    seedChoice('a-unread', [{ id: 'unread', text: 'unread' }])
    const db = t.db
    const unreadable = {
      ...db,
      map: db.map.bind(db),
      none: db.none.bind(db),
      runStatements: db.runStatements.bind(db),
      multi: async (...args: Parameters<typeof db.multi>) => {
        if ((args[1] as string[][])[0].includes('a-unread')) throw new Error('read failed')
        return await db.multi(...args)
      },
    }
    vi.mocked(createSupabaseDirectClient).mockReturnValue(unreadable as typeof db)
    const healthy = Array.from({ length: 25 }, (_, i) => `m${String(i).padStart(2, '0')}`)
    for (const id of healthy) seedChoice(id, [{ id: `${id}-answer`, text: id }])

    await expect(t.run(() => denormalizeAnswers())).rejects.toThrow(
      'Could not copy the answers of 3 markets: a-huge, a-refused, a-unread'
    )
    for (const id of healthy) expect(copiedIds(id)).toEqual([`${id}-answer`])
    expect(copiedIds('market')).toEqual(['A'])
    const failing = (failures: number) =>
      ['a-huge', 'a-refused', 'a-unread'].map((contract_id) => ({ contract_id, failures }))
    expect(queued()).toEqual(failing(1))

    seedChoice('b-new', [{ id: 'new', text: 'new' }])
    logged.mockClear()
    await expect(t.run(() => denormalizeAnswers())).rejects.toThrow('of 3 markets')
    expect(logged.mock.calls[0][1]).toEqual(['b-new', 'a-huge', 'a-refused', 'a-unread'])
    expect(copiedIds('b-new')).toEqual(['new'])
    expect(queued()).toEqual(failing(2))

    // Copied once it can be: off the queue.
    t.sqlite.exec(`drop trigger refuse`)
    vi.mocked(createSupabaseDirectClient).mockReturnValue(db)
    await expect(t.run(() => denormalizeAnswers())).rejects.toThrow(
      'Could not copy the answers of 1 markets: a-huge'
    )
    expect(copiedIds('a-refused')).toEqual(['refused'])
    expect(copiedIds('a-unread')).toEqual(['unread'])
    expect(queued()).toEqual([{ contract_id: 'a-huge', failures: 3 }])
  })

  // D1 can commit a batch and lose its answer. A market written to since is
  // queued again, its count starting over: the retry reads it afresh, never
  // replays the old read's writes, whose count could match and take it off.
  it('copies a market again after a batch committed but its answer was lost', async () => {
    // Two markets in the chunk, as a replay of its writes needed.
    seedChoice('other', [{ id: 'B', text: 'B' }])
    const db = t.db
    let lost = false
    const losesAnAnswer = {
      ...db,
      map: db.map.bind(db),
      none: db.none.bind(db),
      multi: db.multi.bind(db),
      runStatements: async (...args: Parameters<typeof db.runStatements>) => {
        await db.runStatements(...args)
        if (lost) return
        lost = true
        await db.none(`update answers set prob = 0.8 where id = 'A'`)
        throw new Error('Network connection lost')
      },
    }
    vi.mocked(createSupabaseDirectClient).mockReturnValue(losesAnAnswer as typeof db)
    await t.run(() => denormalizeAnswers())
    expect(copiedProb()).toBe(0.8)
    expect(copiedIds('other')).toEqual(['B'])
    expect(queue()).toEqual([])
  })

  // D1 takes at most 1,000 calls in one Worker invocation, a batch counting
  // as one, and the scheduler records the run with the same binding.
  describe('when every copy fails', () => {
    const refuseEveryCopy = (count: number) => {
      for (let i = 0; i < count; i++) {
        const id = `f${String(i).padStart(3, '0')}`
        seedChoice(id, [{ id: `${id}-answer`, text: id }])
      }
      t.sqlite.exec(
        `create trigger refuse before update on contracts
         begin select raise(abort, 'refused'); end`
      )
      vi.spyOn(console, 'error').mockImplementation(() => {})
    }
    const failures = () =>
      t.query<{ failures: number; count: number }>(
        `select failures, count(*) as count from answers_copy_queue
         group by failures order by failures`
      )

    it("stays well within D1's calls, whatever is queued", async () => {
      refuseEveryCopy(260)
      const before = t.calls.length
      await expect(t.run(() => denormalizeAnswers())).rejects.toThrow('of 200 markets')
      expect(t.calls.length - before).toBeLessThan(450)
      expect(failures()).toEqual([
        { failures: 0, count: 61 },
        { failures: 1, count: 200 },
      ])
    })

    it('keeps the failures of the chunks a run finished, if D1 cuts it short', async () => {
      refuseEveryCopy(60)
      const db = t.db
      let calls = 0
      const budget =
        <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
        async (...args: A) => {
          if (++calls > 100) throw new Error('Too many API requests by single Worker invocation')
          return await call(...args)
        }
      const limited = {
        ...db,
        map: budget(db.map.bind(db)),
        none: budget(db.none.bind(db)),
        multi: budget(db.multi.bind(db)),
        runStatements: budget(db.runStatements.bind(db)),
      }
      vi.mocked(createSupabaseDirectClient).mockReturnValue(limited as typeof db)
      await expect(t.run(() => denormalizeAnswers())).rejects.toThrow('Too many API requests')
      // Two chunks of 20 finished, at 43 calls each.
      expect(failures()).toEqual([
        { failures: 0, count: 21 },
        { failures: 1, count: 40 },
      ])
    })
  })

  it('queues nothing for an answer without a market, and both markets of a moved one', async () => {
    seedChoice('other', [{ id: 'B', text: 'B' }])
    await t.run(() => denormalizeAnswers())
    expect(queue()).toEqual([])

    // A legacy answer without a market can be written and deleted.
    t.query(`insert into answers (id, contract_id, "index", text) values ('orphan', null, 0, 'O')`)
    t.query(`update answers set text = 'P' where id = 'orphan'`)
    t.query(`delete from answers where id = 'orphan'`)
    expect(queue()).toEqual([])

    // Moved: the market it left shows it until copied again.
    t.query(`update answers set contract_id = 'other' where id = 'A'`)
    expect(queue()).toEqual([{ contract_id: 'market' }, { contract_id: 'other' }])
    await t.run(() => denormalizeAnswers())
    expect(copiedIds('market')).toEqual([])
    expect(copiedIds('other')).toEqual(['A', 'B'])

    // Taken off a market: that market is queued.
    t.query(`update answers set contract_id = null where id = 'B'`)
    expect(queue()).toEqual([{ contract_id: 'other' }])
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
