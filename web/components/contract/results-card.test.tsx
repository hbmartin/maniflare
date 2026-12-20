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
  waitingHolders: 0,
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

const render = (
  metric?: ContractMetric,
  user: User | null = member,
  metricState: 'loading' | 'failed' | 'ready' = 'ready',
  shown: Contract = contract
) =>
  renderToStaticMarkup(
    <ResultsCard
      contract={shown}
      details={details}
      metric={metric}
      metricState={metricState}
      onRetryMetric={() => {}}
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
  assert.match(won, /Betting profit \+Ṁ16.*Total payout Ṁ36/)
  // The celebration's still tint is there from the server; its canvas only
  // ever comes in the browser.
  assert.doesNotMatch(won, /<canvas/)
  const lost = render({
    answerId: null,
    totalAmountInvested: 20,
    profit: -20,
    payout: 0,
  } as ContractMetric)
  assert.match(lost, /data-result="lost".*−Ṁ20.*Total payout Ṁ0.*Not this time/)
  assert.doesNotMatch(lost, /Betting profit \+Ṁ/)
  assert.match(render(), /data-result="none".*You didn’t bet on this market/)
  // Signed out: no result at all.
  assert.doesNotMatch(render(undefined, null), /Your result/)
})

test("until the Member's metric for this resolution lands, no result, no celebration", () => {
  const stale = {
    answerId: null,
    totalAmountInvested: 20,
    profit: 16,
    payout: 36,
  } as ContractMetric
  const loading = render(stale, member, 'loading')
  assert.match(loading, /data-result="loading".*Loading your result/)
  assert.doesNotMatch(loading, /Betting profit \+Ṁ|You didn’t bet/)
  const failed = render(undefined, member, 'failed')
  assert.match(failed, /data-result="failed".*Couldn’t load your result.*Try again/)
  assert.doesNotMatch(failed, /You didn’t bet/)
})

test('a weighted resolution lists its answers under the outcome', () => {
  const weighted = {
    ...contract,
    outcomeType: 'MULTIPLE_CHOICE',
    mechanism: 'cpmm-multi-1',
    resolution: 'CHOOSE_MULTIPLE',
    answers: [
      { id: 'a', text: 'Alpha' },
      { id: 'b', text: 'Beta' },
    ],
    resolutions: { a: 70, b: 30 },
  } as unknown as Contract
  assert.match(render(undefined, null, 'ready', weighted), /Several answers.*Alpha 70% · Beta 30%/)
})
