import { Answer } from 'common/answer'
import { getCpmmProbability } from 'common/calculate-cpmm'
import {
  convertAnswer,
  convertContract,
  convertLiquidity,
  convertTxn,
} from 'common/db/convert'
import { LiquidityProvision } from 'common/liquidity-provision'
import { Txn } from 'common/txn'

import type { TestDatabase } from './d1'

// Rows for the Jest D1 harness (./d1.ts): Users, Markets with their answers,
// liquidity provisions, and positions, written as the code writes them, and
// read back the same way.

export const seedUser = (
  t: TestDatabase,
  id: string,
  balance = 10_000,
  data: Record<string, unknown> = {}
) =>
  t.insert('users', {
    id,
    name: id,
    username: id,
    balance,
    total_deposits: balance,
    data: { id, name: id, username: id, createdTime: 0, ...data },
  })

/**
 * A Market, as its `data`, and its answers as rows of their own. A
 * multiple choice Market keeps an `answers` key in its data, empty, as
 * getContract fills it from the answers table.
 */
export const seedMarket = (
  t: TestDatabase,
  contract: Record<string, unknown> & { id: string },
  answers: (Partial<Answer> & { id: string })[] = []
) => {
  const { answers: _answers, ...data } = contract
  t.insert('contracts', {
    id: contract.id,
    data: {
      slug: contract.id,
      question: contract.id,
      creatorId: 'creator',
      visibility: 'public',
      createdTime: 0,
      ...data,
      ...('answers' in contract || answers.length > 0 ? { answers: [] } : {}),
    },
  })
  if (answers.length > 0) seedAnswers(t, contract.id, answers)
}

export const seedAnswers = (
  t: TestDatabase,
  contractId: string,
  answers: (Partial<Answer> & { id: string })[]
) =>
  t.insert(
    'answers',
    answers.map((a, i) => ({
      id: a.id,
      contract_id: contractId,
      index: a.index ?? i,
      text: a.text ?? a.id,
      pool_yes: a.poolYes ?? 100,
      pool_no: a.poolNo ?? 100,
      p: a.p ?? 0.5,
      prob:
        a.prob ??
        getCpmmProbability(
          { YES: a.poolYes ?? 100, NO: a.poolNo ?? 100 },
          a.p ?? 0.5
        ),
      total_liquidity: a.totalLiquidity ?? 0,
      subsidy_pool: a.subsidyPool ?? 0,
      is_other: a.isOther ?? false,
      resolution: a.resolution ?? null,
      resolution_time: a.resolutionTime ?? null,
      created_time: a.createdTime ?? 0,
      user_id: a.userId ?? 'creator',
    }))
  )

export const seedLiquidity = (
  t: TestDatabase,
  provisions: LiquidityProvision[]
) =>
  t.insert(
    'contract_liquidity',
    provisions.map((l) => ({
      contract_id: l.contractId,
      liquidity_id: l.id,
      data: l,
    }))
  )

/**
 * A User's position on a Market, as YES shares: what bounds how exactly a
 * liquidity withdrawal can be settled.
 */
export const seedPosition = (
  t: TestDatabase,
  contractId: string,
  userId: string,
  shares: number
) =>
  t.insert('user_contract_metrics', {
    user_id: userId,
    contract_id: contractId,
    data: { userId, contractId, totalShares: { YES: shares } },
    has_shares: true,
    has_yes_shares: true,
    total_shares_yes: shares,
  })

export const readMarket = (t: TestDatabase, id: string) => {
  const [row] = t.query(`select * from contracts where id = '${id}'`)
  if (!row) return undefined
  const contract = convertContract(
    decodeJson(row, ['data']) as never
  ) as unknown as Record<string, unknown>
  if ('answers' in contract) contract.answers = readAnswers(t, id)
  return contract
}

export const readAnswers = (t: TestDatabase, contractId: string) =>
  t
    .query(
      `select * from answers where contract_id = '${contractId}' order by "index"`
    )
    .map((row) => convertAnswer(row as never))

/** The Market's provisions, in the order they were written. */
export const readLiquidity = (t: TestDatabase, contractId: string) =>
  t
    .query(
      `select * from contract_liquidity where contract_id = '${contractId}'
       order by rowid`
    )
    .map(
      (row) =>
        convertLiquidity(
          decodeJson(row, ['data']) as never
        ) as LiquidityProvision
    )

/** Txns of a category, in the order they were written. */
export const readTxns = (t: TestDatabase, category: string): Txn[] =>
  t
    .query(`select * from txns where category = '${category}' order by rowid`)
    .map((row) => convertTxn(decodeJson(row, ['data']) as never))

export const balanceOf = (t: TestDatabase, id: string) =>
  t.query<{ balance: number }>(
    `select balance from users where id = '${id}'`
  )[0]?.balance

const decodeJson = (row: Record<string, unknown>, columns: string[]) => ({
  ...row,
  ...Object.fromEntries(
    columns.map((c) => [
      c,
      typeof row[c] === 'string' ? JSON.parse(row[c] as string) : row[c],
    ])
  ),
})
