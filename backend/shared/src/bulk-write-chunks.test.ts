import { describe, it, expect, beforeEach } from 'vitest'
import { range } from 'lodash'

import type { LimitBet } from 'common/bet'
import { getBulkUpdateLimitOrdersQueryAndValues } from 'api/helpers/bets'
import { splitStatements } from 'shared/db/statements'
import { incrementLoanFieldsQuery } from 'shared/helpers/user-contract-loans'
import { cancelLimitOrdersQuery } from 'shared/supabase/bets'
import { bulkIncrementBalancesQuery } from 'shared/supabase/users'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'

const describeSqlite = sqliteAvailable ? describe : describe.skip

// D1 refuses a statement over 100 KB. A builder given rows enough to pass
// that returns several statements, each under it, that together write
// every row.
describeSqlite('bulk writes past one statement', () => {
  let t: TestDatabase
  const id = (prefix: string, i: number) =>
    `${prefix}${String(i).padStart(6, '0')}`.padEnd(28, 'x')

  beforeEach(() => {
    t = testDatabase()
  })

  const expectChunked = (sql: string) => {
    const statements = splitStatements(sql)
    expect(statements.length).toBeGreaterThan(1)
    for (const s of statements)
      expect(Buffer.byteLength(s, 'utf8')).toBeLessThan(100_000)
  }

  it('increments thousands of balances', async () => {
    const ids = range(6000).map((i) => id('u', i))
    t.insert(
      'users',
      ids.map((uid) => ({ id: uid, username: uid, data: {} }))
    )
    const sql = bulkIncrementBalancesQuery(
      ids.map((uid) => ({ id: uid, balance: 5, totalDeposits: 1 }))
    )
    expectChunked(sql)
    // As bulkIncrementBalances runs it.
    await t.db.runStatements([sql])
    expect(
      t.query(
        `select count(*) as count from users
         where balance = 5 and total_deposits = 1`
      )
    ).toEqual([{ count: 6000 }])
  })

  it('cancels thousands of limit orders, and fills hundreds', async () => {
    const orders = range(8000).map(
      (i) => ({ id: id('b', i), userId: 'u', contractId: 'c' } as LimitBet)
    )
    t.insert(
      'contract_bets',
      orders.map((o) => ({ bet_id: o.id, contract_id: 'c', data: o }))
    )
    const { query } = cancelLimitOrdersQuery(orders)
    expectChunked(query)
    await t.db.multi(query)
    expect(
      t.query(
        `select count(*) as count from contract_bets where is_cancelled = 1`
      )
    ).toEqual([{ count: 8000 }])

    const fills = range(10).map((i) => ({
      matchedBetId: id('m', i),
      amount: 10,
      shares: 20,
      timestamp: 1_700_000_000_000 + i,
    }))
    const { query: fillQuery } = getBulkUpdateLimitOrdersQueryAndValues(
      orders.slice(0, 600).map((bet) => ({
        bet,
        fills,
        isFilled: true,
        amount: 100,
        shares: 200,
      }))
    )
    expectChunked(fillQuery)
    await t.db.multi(fillQuery)
    expect(
      t.query(
        `select count(*) as count from contract_bets
         where is_filled = 1 and json_array_length(data, '$.fills') = 10`
      )
    ).toEqual([{ count: 600 }])
  })

  it("changes the loans on thousands of a User's positions", async () => {
    const contractIds = range(4000).map((i) => id('c', i))
    t.insert(
      'user_contract_metrics',
      contractIds.map((contractId) => ({
        user_id: 'u',
        contract_id: contractId,
        data: { userId: 'u', contractId },
      }))
    )
    const sql = incrementLoanFieldsQuery(
      'u',
      contractIds.map((contractId) => ({ contractId, loanDelta: 3 }))
    )
    expectChunked(sql)
    await t.db.multi(sql)
    expect(
      t.query(
        `select count(*) as count from user_contract_metrics
         where loan = 3 and data ->> 'loan' = 3`
      )
    ).toEqual([{ count: 4000 }])
  })
})
