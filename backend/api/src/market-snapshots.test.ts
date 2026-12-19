import { describe, expect, it } from 'vitest'

import type { MarketCardPage } from 'common/api/market-card'
import { MARKET_LIST_PAGE_SIZE } from 'common/api/market-search-types'
import { isMultiCpmm } from 'common/contract'
import { getUniqueBettorBonusAmount } from 'common/economy'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'
import { seedMarket, seedUser } from 'shared/test/market-fixtures'
import { getMarketCards } from './market-cards'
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

  it('pages across equal timestamps and projects the leading answers with one row batch', async () => {
    const { t, ids } = fixture(MARKET_LIST_PAGE_SIZE + 1)
    t.sqlite.exec(`update answers set pool_yes = 50, prob = 2.0 / 3 where id = 'market0-9'`)
    const page = (cursor?: MarketCardPage['next']) =>
      t.run(
        async () =>
          (await getMarketCards(
            { mode: 'page', cursor },
            { uid: 'reader', role: null, creds: { kind: 'session' } },
            new Request('https://example.com')
          )) as MarketCardPage
      )
    const first = await page()
    expect(t.calls.filter((call) => call.length > 1)).toHaveLength(1)
    expect(first.cards).toHaveLength(MARKET_LIST_PAGE_SIZE)
    expect(first.next).toBeDefined()
    const { market } = first.cards[0]
    expect(market.id).toBe('market0')
    expect(market).not.toHaveProperty('answers')
    if (market.value.kind !== 'choices') throw new Error('Expected leading choices')
    expect(market.value.more).toBe(8)
    expect(market.value.choices.map((c) => c.id)).toEqual(['market0-9', 'market0-0'])
    expect(market.value.choices[0].chance).toBeCloseTo(2 / 3)
    const second = await page(first.next)
    expect(second.next).toBeUndefined()
    expect([...first.cards, ...second.cards].map((c) => c.market.id)).toEqual(ids.sort())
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
