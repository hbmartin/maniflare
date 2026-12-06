import { keyBy } from 'lodash'

import { APIError } from 'common/api/utils'
import type { Insert } from 'common/db/types'
import { Txn } from 'common/txn'
import { removeUndefinedProps } from 'common/util/object'
import { randomHex } from 'common/util/random'
import { SupabaseDirectClient } from 'shared/supabase/init'
import {
  broadcastUserUpdates,
  bulkIncrementBalancesQuery,
  projectBalances,
} from 'shared/supabase/users'
import { onceCommitted } from 'shared/db/client'
import { insertSql } from 'shared/db/write'
import { bulkInsert } from 'shared/supabase/utils'

export type TxnData = Omit<Txn, 'id' | 'createdTime'>

export type RunTxnOptions = {
  /** Count the mana as profit or loss: leave total deposits alone. */
  affectsProfit?: boolean
  /** Let the sender's balance go negative, as for clawing back a bonus. */
  ignoreBalance?: boolean
}

/**
 * Moves mana between Users, Markets and the bank, and records it as a Txn.
 * Reads the Users' balances first, so in a transaction call it before
 * staging writes; the transfer itself is staged.
 */
export async function runTxn(
  tx: SupabaseDirectClient,
  data: TxnData,
  opts: RunTxnOptions = {}
): Promise<Txn> {
  const [txn] = await runTxns(tx, [data], opts)
  return txn
}

/**
 * Several transfers, with one read of the balances they touch: each sender
 * must cover all they send. Stages the transfers, in order.
 */
export async function runTxns(
  tx: SupabaseDirectClient,
  txns: TxnData[],
  opts: RunTxnOptions = {}
): Promise<Txn[]> {
  if (txns.length === 0) return []
  txns.forEach(assertValidTxn)
  const deposits = (amount: number) => (opts.affectsProfit ? 0 : amount)
  const deltas = txns.flatMap(({ amount, fromType, fromId, toType, toId }) => [
    ...(fromType === 'USER'
      ? [{ id: fromId, balance: -amount, totalDeposits: -deposits(amount) }]
      : []),
    ...(toType === 'USER'
      ? [{ id: toId, balance: amount, totalDeposits: deposits(amount) }]
      : []),
  ])
  const updates = keyBy(await projectBalances(tx, deltas), 'id')
  for (const { id } of deltas) {
    // A transfer to oneself changes nothing, so projectBalances skips it.
    const toSelf = txns.some(
      (t) =>
        t.fromType === 'USER' &&
        t.toType === 'USER' &&
        t.fromId === id &&
        t.toId === id
    )
    if (!updates[id] && !toSelf) throw new APIError(404, `User ${id} not found`)
  }
  if (!opts.ignoreBalance) {
    for (const t of txns) {
      if (t.fromType !== 'USER') continue
      const from = updates[t.fromId]
      if (from && from.balance < 0)
        throw new APIError(
          403,
          `Insufficient balance: needed ${t.amount} but had ${
            from.balance + t.amount
          }`
        )
    }
  }

  const written = txns.map(newTxn)
  await tx.runStatements([
    bulkIncrementBalancesQuery(deltas),
    ...insertSql('txns', written.map(txnToRow)),
  ])
  onceCommitted(tx, () => broadcastUserUpdates(Object.values(updates)))
  return written
}

const assertValidTxn = ({ amount, fromType, toType, token }: TxnData) => {
  if (!isFinite(amount)) throw new APIError(400, 'Invalid amount')
  if (amount <= 0) throw new APIError(400, 'Amount must be positive')
  if (token !== 'M$') throw new APIError(400, `Invalid token type: ${token}`)
  if (!['BANK', 'CONTRACT', 'USER'].includes(fromType))
    throw new APIError(
      400,
      `This method does not support transfers from ${fromType}`
    )
  if (!['BANK', 'CONTRACT', 'USER'].includes(toType))
    throw new APIError(
      400,
      `This method does not support transfers to ${toType}`
    )
}

export async function runTxnFromBank(
  tx: SupabaseDirectClient,
  data: Omit<TxnData, 'fromId'> & { fromType: 'BANK' },
  opts?: RunTxnOptions
) {
  return await runTxn(tx, { fromId: 'BANK', ...data }, opts)
}

/** A Txn with its id and time, for writing without reading it back. */
export const newTxn = (data: TxnData) =>
  ({ ...data, id: randomHex(6), createdTime: Date.now() } as Txn)

/** The statement that records a Txn made by newTxn. */
export const insertTxnQuery = (txn: Txn) =>
  insertSql('txns', [txnToRow(txn)])[0]

/** Records a Txn without moving mana. */
export async function insertTxn(tx: SupabaseDirectClient, data: TxnData) {
  const txn = newTxn(data)
  await tx.runStatements([insertTxnQuery(txn)])
  return txn
}

export async function insertTxns(
  pgTransaction: SupabaseDirectClient,
  txns: TxnData[]
) {
  await bulkInsert(pgTransaction, 'txns', txns.map(txnToRow))
}

export const txnToRow = (
  data: TxnData & Partial<Pick<Txn, 'id' | 'createdTime'>>
): Insert<'txns'> =>
  removeUndefinedProps({
    id: data.id,
    created_time: data.createdTime,
    // data is nested an extra level for legacy reasons
    data: removeUndefinedProps({
      data: data.data,
      description: data.description,
    }),
    amount: data.amount,
    from_id: data.fromId,
    to_id: data.toId,
    from_type: data.fromType,
    to_type: data.toType,
    category: data.category,
  })
