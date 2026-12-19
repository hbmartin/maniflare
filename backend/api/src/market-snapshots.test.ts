import { describe, expect, it } from 'vitest'

import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import { isMultiCpmm } from 'common/contract'
import { getUniqueBettorBonusAmount } from 'common/economy'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'
import { seedMarket, seedUser } from 'shared/test/market-fixtures'
import { readMarketRows } from './market-row-details'

// A full page of independent Markets. Leave their embedded copies empty,
// missing or stale. Only the answer rows establish the expected result.
function fixture(count = 1) {
  const t = testDatabase()
  seedUser(t, 'creator')
  seedUser(t, 'reader')
  const ids = Array.from({ length: count }, (_, i) => 'market' + i)
  for (const id of ids) {
    seedMarket(
      t,
      {
        id,
        mechanism: 'cpmm-multi-1',
        outcomeType: 'MULTIPLE_CHOICE',
        shouldAnswersSumToOne: false,
        isResolved: false,
        totalLiquidity: 250,
        token: 'MANA',
        closeTime: Date.now() + 60_000,
      },
      Array.from({ length: 10 }, (_, i) => ({ id: id + '-' + i }))
    )
  }
  return { t, ids }
}

describe.runIf(sqliteAvailable)('Market snapshot reference reads', () => {
  it('reads a page and all its valuation inputs in one batch', async () => {
    const { t, ids } = fixture(MARKET_LIST_PAGE_SIZE)
    const { contracts, details } = await readMarketRows(t.db, ids, 'reader')
    expect(t.calls).toHaveLength(1)
    expect(contracts).toHaveLength(ids.length)
    expect(details).toHaveLength(ids.length)
    expect(contracts.every((c) => isMultiCpmm(c) && c.answers.length === 10)).toBe(true)
  })

  it.each(['empty', 'absent', 'stale'])('uses the full table with a %s copy', async (copy) => {
    const { t, ids } = fixture()
    if (copy === 'absent')
      t.sqlite.exec("update contracts set data = json_remove(data, '$.answers')")
    if (copy === 'stale')
      t.sqlite.exec(`update contracts set data = json_set(data, '$.answers',
        json('[{"id":"market0-0","prob":0.5}]'), '$.answersCopyRevision', 0)`)
    // The pool change and the Market clock commit together.
    t.sqlite.exec(`begin;
      update answers set pool_yes = 50, prob = 2.0 / 3 where id = 'market0-0';
      update contracts set revision = revision + 1;
      commit`)
    const {
      contracts: [market],
    } = await readMarketRows(t.db, ids, 'reader')
    if (!isMultiCpmm(market)) throw new Error('Expected a multi-answer Market')
    expect(market.revision).toEqual(1)
    expect(market.answersRevision).toEqual(1)
    expect(market.answers[0].prob).toBeCloseTo(2 / 3)
    expect(market.answers).toHaveLength(10)
    expect(market.totalLiquidity / market.answers.length).toEqual(25)
    expect(getUniqueBettorBonusAmount(market.totalLiquidity, market.answers.length)).toEqual(6)
  })
})
