import { groupBy, omit, sortBy } from 'lodash'

import type { Answer } from 'common/answer'
import type { Bet } from 'common/bet'
import type { ContractComment } from 'common/comment'
import { type Contract, type CPMMMultiContract, isMultiCpmm } from 'common/contract'
import type { ContractMetric } from 'common/contract-metric'
import type { Group } from 'common/group'
import type { League } from 'common/leagues'
import type { LiquidityProvision } from 'common/liquidity-provision'
import type { PortfolioMetrics } from 'common/portfolio-metrics'
import type { Txn } from 'common/txn'
import type { PrivateUser, User } from 'common/user'
import { coverEmojiFor } from 'common/util/cover-emoji'
import { removeNullOrUndefinedProps, removeUndefinedProps } from 'common/util/object'

import type { Column, Row, TableName } from './types'

// Converters from D1 rows (shared/db decodes JSON and booleans; timestamps are
// epoch ms) to the app's types. They replace the Postgres-row converters.

type SnakeToCamel<S extends string> = S extends `${infer T}_${infer U}`
  ? `${Lowercase<T>}${Capitalize<SnakeToCamel<U>>}`
  : S

const camelize = <S extends string>(s: S) =>
  s.replace(/(_\w)/g, (m) => m[1].toUpperCase()) as SnakeToCamel<S>

// sql column -> converter function, or false to drop it
type TypeConverter<R extends TableName, T extends Record<string, any>> = {
  [key in Column<R>]?: SnakeToCamel<key> extends keyof T
    ? ((r: Row<R>[key]) => T[SnakeToCamel<key>]) | false
    : false
}

/**
 * Converts a row to its app type: the JSON `data` spread first, then each
 * other column camelCased, optionally converted or dropped.
 */
const convertSQLtoTS = <R extends TableName, T extends Record<string, any>>(
  sqlData: Partial<Row<R>> & { data?: any },
  converters: TypeConverter<R, T>,
  expandData = true
) => {
  const { data = {}, ...columns } = sqlData
  const entries = Object.entries(columns).flatMap(([key, value]) => {
    const convert = converters[key as Column<R>]
    if (convert === false) return []
    return [[camelize(key), convert ? (convert as any)(value) : value]]
  })
  const converted = Object.fromEntries(entries)
  return (expandData ? { ...data, ...converted } : converted) as T
}

export const convertBet = (row: Row<'contract_bets'>) =>
  convertSQLtoTS<'contract_bets', Bet>(row, {
    answer_id: (a) => a ?? undefined,
    expires_at: (ts) => ts ?? undefined,
  })

export const convertAnswer = (row: Row<'answers'>): Answer =>
  removeNullOrUndefinedProps({
    id: row.id,
    index: row.index!,
    contractId: row.contract_id!,
    userId: row.user_id!,
    text: row.text!,
    createdTime: row.created_time ?? 0,
    color: row.color!,

    poolYes: row.pool_yes!,
    poolNo: row.pool_no!,
    p: row.p ?? 0.5,
    prob: row.prob!,
    totalLiquidity: row.total_liquidity!,
    subsidyPool: row.subsidy_pool!,

    isOther: row.is_other,

    resolution: row.resolution as any,
    resolutionTime: row.resolution_time ?? undefined,
    resolutionProbability: row.resolution_probability!,
    resolverId: row.resolver_id!,
    resolutionRevision: row.resolution_revision,

    probChanges: {
      day: row.prob_change_day ?? 0,
      week: row.prob_change_week ?? 0,
      month: row.prob_change_month ?? 0,
    },
    imageUrl: row.image_url ?? undefined,
    shortText: row.short_text ?? undefined,
    midpoint: row.midpoint ?? undefined,
    volume: row.volume ?? 0,
  })

/** A market, with the scores that live only in their own columns. */
export const convertContract = <T extends Contract>(
  c: Pick<Row<'contracts'>, 'data'> &
    Partial<
      Pick<
        Row<'contracts'>,
        | 'importance_score'
        | 'freshness_score'
        | 'daily_score'
        | 'home_page_score_adjustment'
        | 'home_page_score_adjustment_expires_at'
        | 'view_count'
        | 'revision'
      >
    >
) =>
  removeUndefinedProps({
    ...(c.data as T),
    // Guessed here, on the server, so pages don't carry the guesses.
    coverEmoji: coverEmojiFor(c.data as T),
    coverEmojiPicked: (c.data as T).coverEmoji ? true : undefined,
    importanceScore: c.importance_score ?? undefined,
    homePageScoreAdjustment: c.home_page_score_adjustment ?? undefined,
    homePageScoreAdjustmentExpiresAt: c.home_page_score_adjustment_expires_at ?? undefined,
    freshnessScore: c.freshness_score ?? undefined,
    viewCount: Number(c.view_count ?? 0),
    dailyScore: c.daily_score ?? undefined,
    revision: c.revision ?? undefined,
    // Only a read of the answers' table sets it (withTableAnswers). The
    // stored copy's own, answersCopyRevision, comes with the rest of data.
    answersRevision: undefined,
  } as T)

/**
 * Gives each multiple-choice market its answers, read from their table in
 * the same batch as the markets, and the revision they were read at
 * (Contract.answersRevision): the market's own, in place of the stored
 * copy's. Every reader that attaches answers from their table uses it.
 */
export const withTableAnswers = <C extends Contract>(
  contracts: C[],
  answerRows: Row<'answers'>[]
) => {
  // Group the answers in one pass. Filtering every answer once per contract
  // is O(contracts x answers), which froze an API worker for 12 minutes on
  // 2026-11-21 when a request passed it a whole account's markets.
  const answersByContract = groupBy(answerRows.map(convertAnswer), (a) => a.contractId)
  for (const contract of contracts) {
    if (!isMultiCpmm(contract)) continue
    const multiContract = contract as CPMMMultiContract
    multiContract.answers = sortBy(answersByContract[contract.id] ?? [], (a) => a.index)
    multiContract.answersRevision = contract.revision
    delete multiContract.answersCopyRevision
  }
  return contracts
}

export const convertTxn = (row: Row<'txns'>): Txn =>
  ({
    id: row.id,
    amount: row.amount,
    fromId: row.from_id,
    toId: row.to_id,
    fromType: row.from_type,
    toType: row.to_type,
    category: row.category,
    createdTime: row.created_time,
    token: 'M$',
    description: row.data.description,
    data: row.data.data,
  }) as Txn

/** A position row; the loan columns are authoritative over the blob's. */
export const convertContractMetric = (
  row: Pick<Row<'user_contract_metrics'>, 'data' | 'loan' | 'margin_loan'> & {
    current_username?: string | null
  }
): ContractMetric => {
  const username = row.current_username || row.data.userUsername
  return removeUndefinedProps({
    ...row.data,
    loan: row.loan ?? row.data.loan ?? 0,
    marginLoan: row.margin_loan ?? row.data.marginLoan ?? 0,
    userUsername: username,
    userName: username || (row.data.userName ? 'Unknown user' : undefined),
  })
}

export const convertLiquidity = (row: Row<'contract_liquidity'>): LiquidityProvision => ({
  ...row.data,
  id: row.liquidity_id,
  contractId: row.contract_id,
})

export const convertContractComment = (row: Row<'contract_comments'>) =>
  convertSQLtoTS<'contract_comments', ContractComment>(row, {
    created_time: (ts) => ts ?? undefined!,
  })

export const convertGroup = (row: Row<'groups'>): Group => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  about: row.about as any,
  creatorId: row.creator_id!,
  createdTime: row.created_time,
  totalMembers: row.total_members ?? 0,
  bannerUrl: row.banner_url || undefined,
  privacyStatus: row.privacy_status as any,
  importanceScore: row.importance_score ?? 0,
})

export const convertLeague = (row: Row<'leagues'>) => convertSQLtoTS<'leagues', League>(row, {})

export const convertPortfolioHistory = (
  row: Row<'user_portfolio_history'> | Row<'user_portfolio_history_latest'>
): PortfolioMetrics => {
  const investmentValue = +(row.investment_value ?? 0)
  const totalDeposits = +(row.total_deposits ?? 0)
  const balance = +(row.balance ?? 0)
  return {
    timestamp: row.ts ?? 0,
    investmentValue,
    totalDeposits,
    balance,
    loanTotal: +(row.loan_total ?? 0),
    // Worked out from the snapshot, as everywhere else: the stored column is
    // no longer written.
    profit: balance + investmentValue - totalDeposits,
    userId: row.user_id,
  }
}

export function convertUser(row: Row<'users'>): User
export function convertUser(row: Row<'users'> | null): User | null {
  if (!row) return null
  return {
    ...omit(row.data, ['cashBalance', 'spiceBalance', 'totalCashDeposits']),
    id: row.id,
    name: row.username,
    username: row.username,
    createdTime: row.created_time,
    balance: row.balance,
    totalDeposits: row.total_deposits,
    isBot: row.is_bot,
    role: row.role ?? undefined,
  } as User
}

export function convertPrivateUser(row: Row<'private_users'>): PrivateUser
export function convertPrivateUser(row: Row<'private_users'> | null): PrivateUser | null {
  return row ? (row.data as PrivateUser) : null
}
