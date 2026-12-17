// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { Answer } from 'common/answer'
import type { CPMMMultiContract } from 'common/contract'
import { BinaryMultiAnswersPanel, versusOutcome } from './binary-multi-answers-panel'

vi.mock('web/hooks/use-user', () => ({ useUser: () => ({ id: 'bettor' }) }))
vi.mock('web/lib/service/analytics', () => ({ track: () => {} }))

const answer = (id: string, text: string, prob: number, index: number) =>
  ({ id, text, prob, index, contractId: 'm', userId: 'creator' }) as Answer
const market = {
  id: 'm',
  creatorId: 'creator',
  question: 'Who wins the bake-off?',
  outcomeType: 'MULTIPLE_CHOICE',
  mechanism: 'cpmm-multi-1',
  shouldAnswersSumToOne: true,
  addAnswersMode: 'DISABLED',
  isResolved: false,
  closeTime: Date.now() + 86_400_000,
  answers: [answer('a', 'Ada’s lemon tart', 0.55, 0), answer('b', 'Bo’s rye loaf', 0.45, 1)],
} as unknown as CPMMMultiContract

test('the main (first) answer is the YES side; the other is NO', () => {
  expect(versusOutcome(market, market.answers[0])).toBe('YES')
  expect(versusOutcome(market, market.answers[1])).toBe('NO')
})

test('each row bets on its own side', () => {
  const onBet = vi.fn()
  const container = document.createElement('div')
  const root = createRoot(container)
  act(() => root.render(<BinaryMultiAnswersPanel contract={market} onBet={onBet} />))
  const rows = [...container.querySelectorAll('button[aria-haspopup="dialog"]')]
  expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
    'Bet on Ada’s lemon tart, 55%',
    'Bet on Bo’s rye loaf, 45%',
  ])
  act(() => (rows[1] as HTMLButtonElement).click())
  expect(onBet).toHaveBeenLastCalledWith('NO')
  act(() => (rows[0] as HTMLButtonElement).click())
  expect(onBet).toHaveBeenLastCalledWith('YES')
  act(() => root.unmount())
})
