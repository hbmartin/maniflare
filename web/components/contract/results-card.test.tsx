import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { test, vi } from 'vitest'

import type { Contract } from 'common/contract'
import type { ContractMetric } from 'common/contract-metric'
import type { User } from 'common/user'

import { ResultsCard } from './results-card'

vi.mock('./your-position-card', () => ({ YourBetsList: () => null }))
vi.mock('web/components/widgets/avatar', () => ({ Avatar: () => null }))
vi.mock('web/components/widgets/user-link', () => ({
  UserLink: (props: { user: { name: string } }) => <a>{props.user.name}</a>,
}))
vi.mock('web/components/widgets/date-time', () => ({
  DateTime: (props: { time: number }) => <time>{props.time}</time>,
}))

const contract = {
  id: 'm',
  outcomeType: 'BINARY',
  mechanism: 'cpmm-1',
  isResolved: true,
  resolution: 'YES',
  resolutionTime: 1000,
} as Contract
const member = { id: 'u', username: 'dave' } as User
const details = {
  hasApiBets: false,
  firstCaller: {
    id: 'c',
    username: 'carol',
    name: 'Carol',
    outcome: 'YES' as const,
    prob: 0.35,
    time: 500,
  },
  biggestWinner: { id: 'c', username: 'carol', name: 'Carol', profit: 60 },
}

const render = (metric?: ContractMetric, user: User | null = member) =>
  renderToStaticMarkup(
    <ResultsCard
      contract={contract}
      details={details}
      metric={metric}
      user={user}
      yourNewBets={[]}
      chart={<figure>chart</figure>}
    />
  )

test('the outcome, the first caller with the Chance then, the biggest winner and the chart', () => {
  const html = render()
  assert.match(html, /Resolved.*YES/)
  assert.match(html, /First caller.*Carol.*bet YES at 35%/)
  assert.match(html, /Biggest winner.*Carol.*\+Ṁ60/)
  assert.match(html, /<figure>chart<\/figure>/)
})

test("the Member's own result: a win says so, a loss gets a kind line", () => {
  const won = render({
    answerId: null,
    totalAmountInvested: 20,
    profit: 16,
    payout: 36,
  } as ContractMetric)
  assert.match(won, /data-result="won"/)
  assert.match(won, /You won Ṁ16.*Paid Ṁ36/)
  // The celebration's still tint is there from the server; its canvas only
  // ever comes in the browser.
  assert.doesNotMatch(won, /<canvas/)
  const lost = render({
    answerId: null,
    totalAmountInvested: 20,
    profit: -20,
    payout: 0,
  } as ContractMetric)
  assert.match(lost, /data-result="lost".*−Ṁ20.*Paid Ṁ0.*Not this time/)
  assert.doesNotMatch(lost, /You won/)
  assert.match(render(), /data-result="none".*You didn’t bet on this market/)
  // Signed out: no result at all.
  assert.doesNotMatch(render(undefined, null), /Your result/)
})
