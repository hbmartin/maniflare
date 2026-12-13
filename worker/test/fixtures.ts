import { env } from 'cloudflare:test'

import type { Bet } from 'common/bet'
import type { Contract, CPMMMultiContract } from 'common/contract'
import type { ContractMetric } from 'common/contract-metric'
import { getNewContract } from 'common/new-contract'
import type { User } from 'common/user'
import { answerToRow } from 'shared/supabase/answers'
import { seed, type Member } from './helpers'

// Markets, bets and positions written straight to D1, shaped as the app
// writes them, for tests that need them without going through trading.

import { DAY_MS, HOUR_MS } from 'common/util/time'

export { DAY_MS, HOUR_MS } from 'common/util/time'

/** The fields of a Member a Market's creator needs. */
export const creatorOf = (member: Member, name: string): User =>
  ({
    id: member.id,
    name,
    username: member.username,
    avatarUrl: `https://example.test/${member.username}.png`,
    createdTime: 0,
  }) as User

type MarketProps = Partial<Parameters<typeof getNewContract>[0]> & {
  data?: Partial<Contract>
  importanceScore?: number
}

/**
 * A Market as create-market writes it: the data blob, the scores beside it,
 * a multi Market's answers in their own table too, and its creator following
 * it. Binary, listed and closing in a week unless `props` say otherwise.
 */
export async function seedMarket(creator: User, id: string, props: MarketProps = {}) {
  const { data, importanceScore = 0, ...rest } = props
  const contract = {
    ...getNewContract({
      id,
      slug: id,
      creator,
      question: `Will ${id} happen?`,
      description: '',
      outcomeType: 'BINARY',
      initialProb: 50,
      ante: 100,
      closeTime: Date.now() + 7 * DAY_MS,
      visibility: 'public',
      token: 'MANA',
      min: 0,
      max: 0,
      isLogScale: false,
      answers: [],
      unit: undefined,
      midpoints: undefined,
      timezone: undefined,
      voterVisibility: undefined,
      pollType: undefined,
      maxSelections: undefined,
      ...rest,
    } as Parameters<typeof getNewContract>[0]),
    ...data,
  } as Contract
  await seed('contracts', {
    id,
    data: contract,
    importance_score: importanceScore,
  })
  await seed('contract_follows', { contract_id: id, follow_id: creator.id })
  if (contract.mechanism === 'cpmm-multi-1' || contract.mechanism === 'cpmm-multi-2')
    await seed('answers', (contract as CPMMMultiContract).answers.map(answerToRow))
  return contract
}

// Write the original JSON shape of a market from an older database.
export const setStoredMarketToken = (id: string, token: string | null | undefined) =>
  token === undefined
    ? env.DB.prepare("update contracts set data = json_remove(data, '$.token') where id = ?")
        .bind(id)
        .run()
    : env.DB.prepare("update contracts set data = json_set(data, '$.token', ?) where id = ?")
        .bind(token, id)
        .run()

let betCount = 0

/** A filled YES bet of 100 an hour ago, unless `props` say otherwise. */
export async function seedBet(user: Member, contractId: string, props: Partial<Bet> = {}) {
  const id = `bet${++betCount}`
  const createdTime = props.createdTime ?? Date.now() - HOUR_MS + betCount
  const data = {
    id,
    userId: user.id,
    contractId,
    createdTime,
    amount: 100,
    shares: 150,
    outcome: 'YES',
    probBefore: 0.5,
    probAfter: 0.6,
    loanAmount: 0,
    fees: { creatorFee: 0, platformFee: 0, liquidityFee: 0 },
    isRedemption: false,
    visibility: 'public',
    ...props,
  }
  await seed('contract_bets', {
    bet_id: id,
    contract_id: contractId,
    created_time: createdTime,
    data,
  })
  return data as Bet
}

/** A User's YES position on a Market (or one answer), in profit. */
export function seedMetric(user: Member, contractId: string, props: Partial<ContractMetric> = {}) {
  const m = {
    userId: user.id,
    contractId,
    answerId: null,
    hasShares: true,
    hasYesShares: true,
    hasNoShares: false,
    totalShares: { YES: 150 },
    invested: 100,
    payout: 120,
    profit: 20,
    profitPercent: 20,
    loan: 0,
    marginLoan: 0,
    lastBetTime: Date.now() - HOUR_MS,
    totalAmountInvested: 100,
    totalAmountSold: 0,
    lastProb: null,
    from: undefined,
    ...props,
  } as ContractMetric
  return seed('user_contract_metrics', {
    user_id: m.userId,
    contract_id: m.contractId,
    answer_id: m.answerId,
    data: m,
    has_shares: m.hasShares,
    has_yes_shares: m.hasYesShares,
    has_no_shares: m.hasNoShares,
    total_shares_yes: m.totalShares.YES ?? null,
    total_shares_no: m.totalShares.NO ?? null,
    profit: m.profit,
    loan: m.loan,
    margin_loan: m.marginLoan ?? 0,
  })
}
