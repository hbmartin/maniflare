import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { Notification } from 'common/notification'
import {
  bonusRollupItems,
  bonusRollupText,
  inboxTabFor,
  isBonusRollup,
  repeatsPreviousMarket,
} from './inbox-items'

const day = Date.UTC(2026, 11, 16, 18)
const notice = (fields: Partial<Notification>) =>
  ({
    id: String(Math.random()),
    userId: 'u',
    createdTime: day,
    isSeen: false,
    ...fields,
  }) as Notification
const bonus = (market: string, amount: number, minutes = 0) =>
  notice({
    sourceType: 'bonus',
    reason: 'unique_bettors_on_your_contract',
    sourceContractId: market,
    sourceTitle: 'Market ' + market,
    sourceText: String(amount),
    createdTime: day - minutes * 60_000,
  })
const quest = (amount: number, minutes = 0) =>
  notice({
    sourceType: 'quest_reward',
    reason: 'quest_payout',
    sourceTitle: 'Quests',
    sourceText: String(amount),
    createdTime: day - minutes * 60_000,
  })
const comment = (market: string) =>
  notice({ sourceType: 'comment', reason: 'all_comments_on_my_markets', sourceContractId: market })

test('old ?tab values open the renamed tabs, in any case', () => {
  assert.equal(inboxTabFor(undefined), 'all')
  assert.equal(inboxTabFor('general'), 'all')
  assert.equal(inboxTabFor('Following'), 'new-markets')
  assert.equal(inboxTabFor('mentions'), 'mentions')
  assert.equal(inboxTabFor('new-markets'), 'new-markets')
  assert.equal(inboxTabFor('SETTINGS'), 'settings')
  assert.equal(inboxTabFor('nonsense'), 'all')
})

test("a day's mana bonuses roll up into one line with their total", () => {
  const bonuses = [bonus('a', 10), bonus('a', 15, 5), bonus('b', 25, 10), quest(25, 20)]
  assert.equal(isBonusRollup(bonuses), true)
  assert.equal(isBonusRollup([bonus('a', 10)]), false)
  assert.equal(isBonusRollup([bonus('a', 10), comment('a')]), false)

  assert.equal(bonusRollupText(bonuses, day + 60_000, 'UTC'), 'Ṁ75 in bonuses today')
  assert.equal(bonusRollupText(bonuses, day + 86_400_000, 'UTC'), 'Ṁ75 in bonuses on Dec 16')
  // The Member's day: 6 PM UTC on the 16th is the 17th in Tokyo.
  assert.equal(
    bonusRollupText(bonuses, Date.UTC(2026, 11, 17, 1), 'Asia/Tokyo'),
    'Ṁ75 in bonuses today'
  )

  // A market's new-trader bonuses are one line; each quest payout is its own.
  const items = bonusRollupItems([...bonuses, quest(5, 30)])
  assert.deepEqual(
    items.map((n) => [n.sourceType, n.sourceTitle, n.sourceText]),
    [
      ['bonus', 'Market a', '25'],
      ['bonus', 'Market b', '25'],
      ['quest_reward', 'Quests', '25'],
      ['quest_reward', 'Quests', '5'],
    ]
  )
})

test('an item about the market the one before it named leaves the title out', () => {
  const newMarket = notice({ reason: 'contract_from_followed_user', sourceContractId: 'a' })
  const moves = notice({ reason: 'market_movements', sourceContractId: 'a' })
  assert.deepEqual(
    repeatsPreviousMarket([
      [comment('a')],
      [comment('a'), comment('a')],
      [comment('a')],
      [comment('b')],
      [newMarket],
      [comment('a')],
      [moves],
      [moves],
      [bonus('a', 5), bonus('a', 5)],
      [bonus('a', 5)],
      [bonus('a', 5)],
      [comment('a'), comment('b')],
      [comment('b')],
    ]),
    [false, true, true, false, false, false, false, false, false, false, true, false, false]
  )
})
