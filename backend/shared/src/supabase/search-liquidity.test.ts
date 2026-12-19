import { expect, test } from 'vitest'

import { answerCostTiers, liquidityTiers } from 'common/tier'
import { testDatabase } from 'shared/test/d1'
import { seedMarket } from 'shared/test/market-fixtures'
import { getSearchContractSQL } from './search-contracts'

const search = (liquidity: number, limit = 40) =>
  getSearchContractSQL({
    uid: 'reader',
    membershipOnly: true,
    term: '',
    sort: 'newest',
    filter: 'open',
    contractType: 'ALL',
    offset: 0,
    limit,
    liquidity,
  })

test.each(['cpmm-multi-1', 'cpmm-multi-2'])(
  'filters %s before pagination using all answer rows',
  (mechanism) => {
    const t = testDatabase()
    const market = (id: string, createdTime: number, count: number) =>
      seedMarket(
        t,
        {
          id,
          createdTime,
          mechanism,
          totalLiquidity: 250,
          isResolved: false,
          token: 'MANA',
          outcomeType: 'MULTIPLE_CHOICE',
          shouldAnswersSumToOne: false,
        },
        Array.from({ length: count }, (_, i) => ({ id: id + i }))
      )
    market('ten', 4, 10)
    market('three', 3, 3)
    market('one', 2, 1)
    market('empty', 1, 0)
    t.sqlite.exec(`update answers set resolution = 'YES' where id = 'three0'`)
    const ids = (limit?: number) => t.query<{ id: string }>(search(1000, limit)).map((r) => r.id)
    // 250/10 and 250/3 both fall short of 100. One of the three is settled.
    expect(ids()).toEqual(['one', 'empty'])
    t.sqlite.exec(`update contracts set data = json_remove(data, '$.answers')`)
    expect(ids(1)).toEqual(['one'])
    t.sqlite.exec(`update contracts set data = json_set(data, '$.answers', json('[{"id":"old"}]'))`)
    expect(ids()).toEqual(['one', 'empty'])
    t.sqlite.exec(`delete from answers where id = 'three1'`)
    expect(ids(1)).toEqual(['three'])
    const plan = t.query<{ detail: string }>('explain query plan ' + search(1000))
    expect(plan.some((r) => r.detail.includes('answer_contract_id'))).toBe(true)
  }
)

test('uses per-answer thresholds only on multi-answer CPMMs and includes the exact threshold', () => {
  const t = testDatabase()
  seedMarket(t, { id: 'binary', mechanism: 'cpmm-1', outcomeType: 'BINARY', token: 'MANA' })
  seedMarket(
    t,
    { id: 'multi', mechanism: 'cpmm-multi-1', outcomeType: 'MULTIPLE_CHOICE', token: 'MANA' },
    [{ id: 'a' }, { id: 'b' }]
  )
  for (const [index, threshold] of liquidityTiers.entries()) {
    const atTier = 2 * answerCostTiers[index]
    const ids = () => t.query<{ id: string }>(search(threshold)).map((r) => r.id)
    t.sqlite.exec(`update contracts set data = json_set(data, '$.totalLiquidity',
      case id when 'binary' then ${threshold} else ${atTier} end)`)
    expect(ids()).toEqual(['binary', 'multi'])
    t.sqlite.exec(`update contracts set data = json_set(data, '$.totalLiquidity',
      (data ->> '$.totalLiquidity') - 0.5)`)
    expect(ids()).toEqual([])
  }
})
