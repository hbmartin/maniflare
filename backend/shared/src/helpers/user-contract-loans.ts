import { pgp, SupabaseDirectClient } from 'shared/supabase/init'
import { MS_PER_DAY } from 'common/loans'
import { uniqBy } from 'lodash'
import { NO_OP_SQL } from 'shared/db/statements'
import { chunkedSql } from 'shared/db/write'

// The builders return statements for multi, as many as keep each under D1's
// statement limit: a User can hold thousands of positions.

export type LoanTrackingRow = {
  id?: number
  user_id: string
  contract_id: string
  answer_id: string | null
  loan_day_integral: number
  last_loan_update_time: number
}

export const getLoanTrackingRows = async (
  pg: SupabaseDirectClient,
  userId: string,
  contractIds: string[]
) => {
  if (contractIds.length === 0) return []
  return pg.manyOrNone<LoanTrackingRow>(
    `SELECT * FROM user_contract_loans
     WHERE user_id = $1 AND contract_id in ($2:list)`,
    [userId, contractIds]
  )
}

export const getLoanTrackingForContract = async (
  pg: SupabaseDirectClient,
  contractId: string,
  answerId?: string
) => {
  return pg.manyOrNone<LoanTrackingRow>(
    `SELECT * FROM user_contract_loans
     WHERE contract_id = $1
       AND ($2 IS NULL OR answer_id = $2 OR answer_id IS NULL)`,
    [contractId, answerId ?? null]
  )
}

export const upsertLoanTrackingQuery = (
  rows: Omit<LoanTrackingRow, 'id'>[]
): string => {
  if (rows.length === 0) return NO_OP_SQL

  return chunkedSql(
    `
    INSERT INTO user_contract_loans (user_id, contract_id, answer_id, loan_day_integral, last_loan_update_time)
    VALUES `,
    rows.map((r) =>
      pgp.as.format('($1, $2, $3, $4, $5)', [
        r.user_id,
        r.contract_id,
        r.answer_id,
        r.loan_day_integral,
        r.last_loan_update_time,
      ])
    ),
    ', ',
    `
    ON CONFLICT (user_id, contract_id, answer_key)
    DO UPDATE SET
      loan_day_integral = excluded.loan_day_integral,
      last_loan_update_time = excluded.last_loan_update_time
  `
  )
}

export type LoanDelta = {
  contractId: string
  answerId?: string | null
  loanDelta?: number
  marginLoanDelta?: number
}

/**
 * Applies loan/marginLoan changes relative to the values currently stored,
 * touching only the loan columns (and their mirrors in data).
 *
 * Loan endpoints must use this rather than bulkUpdateContractMetricsQuery:
 * a full-row upsert writes back whatever snapshot the caller read, so two
 * racing loans record the debt once, and a loan racing a sell can restore
 * shares that were just sold.
 */
export const incrementLoanFieldsQuery = (
  userId: string,
  deltas: LoanDelta[]
): string => {
  // UPDATE ... FROM applies at most one source row per target, so merge
  // duplicate keys rather than silently dropping all but one.
  const merged = new Map<string, Required<LoanDelta>>()
  for (const d of deltas) {
    const key = `${d.contractId}-${d.answerId ?? ''}`
    const existing = merged.get(key) ?? {
      contractId: d.contractId,
      answerId: d.answerId ?? null,
      loanDelta: 0,
      marginLoanDelta: 0,
    }
    existing.loanDelta += d.loanDelta ?? 0
    existing.marginLoanDelta += d.marginLoanDelta ?? 0
    merged.set(key, existing)
  }
  const rows = [...merged.values()].filter(
    (d) => d.loanDelta !== 0 || d.marginLoanDelta !== 0
  )
  if (rows.length === 0) return NO_OP_SQL

  const values = rows.map((d) =>
    pgp.as.format('($1, $2, $3, $4)', [
      d.contractId,
      d.answerId,
      d.loanDelta,
      d.marginLoanDelta,
    ])
  )

  // SET expressions all see the pre-update row, so the column and data
  // mirror get the same value.
  const loan = 'max(0, coalesce(user_contract_metrics.loan, 0) + v.loan_delta)'
  const marginLoan =
    'max(0, coalesce(user_contract_metrics.margin_loan, 0) + v.margin_loan_delta)'
  return chunkedSql(
    'WITH v(contract_id, answer_id, loan_delta, margin_loan_delta) AS (VALUES ',
    values,
    ', ',
    `)
     UPDATE user_contract_metrics
     SET loan = ${loan},
         margin_loan = ${marginLoan},
         data = json_set(data, '$.loan', ${loan}, '$.marginLoan', ${marginLoan})
     FROM v` +
      pgp.as.format(
        `
     WHERE user_contract_metrics.user_id = $1
       AND user_contract_metrics.contract_id = v.contract_id
       AND coalesce(user_contract_metrics.answer_id, '') = coalesce(v.answer_id, '')`,
        [userId]
      )
  )
}

/**
 * Accrues loan_day_integral up to `now` using the margin loan currently
 * stored on the metric row, then stamps last_loan_update_time = now.
 * Must run before the marginLoan change it precedes, so the accrual uses the
 * old principal.
 */
export const accrueLoanTrackingQuery = (
  userId: string,
  keys: { contractId: string; answerId?: string | null }[],
  now: number
): string => {
  if (keys.length === 0) return NO_OP_SQL
  const values = uniqBy(keys, (k) => `${k.contractId}-${k.answerId ?? ''}`).map(
    (k) => pgp.as.format('($1, $2)', [k.contractId, k.answerId ?? null])
  )

  // `where true` keeps SQLite from reading the upsert's ON as a join's.
  return chunkedSql(
    'WITH v(contract_id, answer_id) AS (VALUES ',
    values,
    ', ',
    `)
     INSERT INTO user_contract_loans (user_id, contract_id, answer_id, loan_day_integral, last_loan_update_time)` +
      pgp.as.format(
        `
     SELECT $1, v.contract_id, v.answer_id, 0, $2 FROM v WHERE true`,
        [userId, now]
      ) +
      `
     ON CONFLICT (user_id, contract_id, answer_key)
     DO UPDATE SET
       loan_day_integral = user_contract_loans.loan_day_integral
         + coalesce((
             SELECT ucm.margin_loan FROM user_contract_metrics ucm
             WHERE ucm.user_id = user_contract_loans.user_id
               AND ucm.contract_id = user_contract_loans.contract_id
               AND coalesce(ucm.answer_id, '') = user_contract_loans.answer_key
           ), 0)
         * max(0, excluded.last_loan_update_time - user_contract_loans.last_loan_update_time)
         / ${MS_PER_DAY}.0,
       last_loan_update_time = excluded.last_loan_update_time`
  )
}
