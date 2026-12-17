import { groupBy, keyBy } from 'lodash'

import type { CPMMMultiContract } from 'common/contract'
import type { User } from 'common/user'
import type { SupabaseDirectClient } from 'shared/supabase/init'
import {
  calculateNewPortfolioMetricsWithContractMetrics,
  readUnresolvedPositions,
  unresolvedPositionsStatements,
} from './update-user-portfolio-histories-core'

/**
 * A Member's money, live, as GLOSSARY.md defines it. Every page that shows
 * Net worth, Betting profit or Total gain reads these, so they agree.
 */
export type MemberMoney = {
  userId: string
  /** The Mana they can bet or send right now. */
  balance: number
  /** Their open Positions' value at the current Chances, minus their Loans. */
  investmentValue: number
  loanTotal: number
  /** Balance, plus open Position values, minus Loans. */
  netWorth: number
  /** Mana received other than from Bets: starting Mana, bonuses, Transfers, … */
  totalDeposits: number
  /** Net worth minus all Mana received any other way. */
  bettingProfit: number
  /** The Mana their Invitation started them with. */
  startingMana: number
  /** Net worth minus starting Mana: growth from any source. */
  totalGain: number
}

/** The live money of each of `userIds` that exists. */
export async function getMembersMoney(
  pg: SupabaseDirectClient,
  userIds: string[]
): Promise<Record<string, MemberMoney>> {
  if (userIds.length === 0) return {}
  // One batch, so the balances and the positions come from the same moment:
  // a bet or resolution committing in between would otherwise count its
  // mana twice or not at all.
  const [users, starts, ...positionRows] = await pg.multi(
    [
      `select id, balance, total_deposits from users where id in ($1:list)`,
      `select to_id as user_id, sum(amount) as amount from txns
      where category = 'SIGNUP_BONUS' and to_type = 'USER' and to_id in ($1:list)
      group by to_id`,
      ...unresolvedPositionsStatements(),
    ].join(';\n'),
    [userIds]
  )
  const positions = readUnresolvedPositions(positionRows)

  const contractsById = keyBy(positions.contracts, (c) => c.id)
  for (const [contractId, answers] of Object.entries(
    groupBy(positions.answers, (a) => a.contractId)
  )) {
    const contract = contractsById[contractId] as CPMMMultiContract | undefined
    if (contract) contract.answers = answers
  }
  const metricsByUserId = groupBy(positions.metrics, (m) => m.userId)
  const startingManaByUserId = Object.fromEntries(
    (starts as { user_id: string; amount: number }[]).map((s) => [s.user_id, s.amount])
  )

  return Object.fromEntries(
    (users as { id: string; balance: number; total_deposits: number }[]).map((row) => {
      const member = {
        id: row.id,
        balance: row.balance,
        totalDeposits: row.total_deposits,
      } as User
      const { investmentValue, loanTotal } = calculateNewPortfolioMetricsWithContractMetrics(
        member,
        contractsById,
        metricsByUserId[row.id] ?? []
      )
      return [
        row.id,
        memberMoney(
          row.id,
          row.balance,
          investmentValue,
          loanTotal,
          row.total_deposits,
          startingManaByUserId[row.id] ?? 0
        ),
      ]
    })
  )
}

/** The Mana a Member's Invitation started them with: 0 if none. */
export async function getStartingMana(pg: SupabaseDirectClient, userId: string) {
  const row = await pg.oneOrNone<{ amount: number | null }>(
    `select sum(amount) as amount from txns
    where category = 'SIGNUP_BONUS' and to_type = 'USER' and to_id = $1`,
    [userId]
  )
  return row?.amount ?? 0
}

/** The derived figures, from a Member's balance, positions and deposits. */
export function memberMoney(
  userId: string,
  balance: number,
  investmentValue: number,
  loanTotal: number,
  totalDeposits: number,
  startingMana: number
): MemberMoney {
  const netWorth = balance + investmentValue
  return {
    userId,
    balance,
    investmentValue,
    loanTotal,
    netWorth,
    totalDeposits,
    bettingProfit: netWorth - totalDeposits,
    startingMana,
    totalGain: netWorth - startingMana,
  }
}

/**
 * The Members a leaderboard ranks, as a condition on `users` (aliased
 * `alias`): not bots, deactivated or banned from posting.
 */
export const rankedMembersSql = (alias = 'users') =>
  `${alias}.is_bot = false
    and ${alias}.deactivated_time is null
    and coalesce(${alias}.data ->> '$.isBannedFromPosting', 0) = 0
    and coalesce(${alias}.data ->> '$.userDeleted', 0) = 0`

async function getRankedMemberIds(pg: SupabaseDirectClient) {
  return await pg.map(
    `select id from users where ${rankedMembersSql()}`,
    [],
    (r: { id: string }) => r.id
  )
}

/** The figures a leaderboard can rank Members by. */
export type MoneyRanking = 'bettingProfit' | 'totalGain'

/**
 * Every ranked Member's live money, best first by `by`. Ties keep the same
 * rank (rankAt).
 */
export async function getMoneyRanking(pg: SupabaseDirectClient, by: MoneyRanking) {
  const money = await getMembersMoney(pg, await getRankedMemberIds(pg))
  return Object.values(money).sort((a, b) => b[by] - a[by] || a.userId.localeCompare(b.userId))
}

/**
 * The rank of the Member at `index` of a ranking sorted best first by `by`:
 * one more than the number of Members with a higher whole-mana figure, so
 * Members who show the same amount share a rank.
 */
export function rankAt(ranking: MemberMoney[], index: number, by: MoneyRanking) {
  const shown = Math.round(ranking[index][by])
  return ranking.filter((m) => Math.round(m[by]) > shown).length + 1
}
