import { APIError } from 'common/api/utils'
import { BountiedQuestionContract } from 'common/contract'
import { BountyAddedTxn, BountyAwardedTxn, BountyCanceledTxn } from 'common/txn'
import { formatMoneyAtMost, formatMoneyPrecise } from 'common/util/format'
import { createSupabaseDirectClient, SupabaseTransaction } from 'shared/supabase/init'
import { updateData } from 'shared/supabase/utils'
import { getContract, getUser } from 'shared/utils'
import { advanceMarketRevision } from 'shared/market-revision'
import { broadcastUpdatedContract } from 'shared/websockets/helpers'
import { runTxn } from './run-txn'

// A bountied question's bounty, added to, awarded and cancelled. Each runs in
// the write coordinator: the question and the balances read, then the
// transfer and the question's totals written in one batch.

const getBountiedQuestion = async (
  tx: SupabaseTransaction,
  contractId: string,
  status: 400 | 403 = 400
) => {
  const contract = await getContract(tx, contractId)
  if (!contract) throw new APIError(404, `Market ${contractId} not found`)
  if (contract.outcomeType !== 'BOUNTIED_QUESTION')
    throw new APIError(status, "This market doesn't have a bounty")
  return contract as BountiedQuestionContract
}

const writeBounty = async (
  tx: SupabaseTransaction,
  contract: BountiedQuestionContract,
  update: Partial<BountiedQuestionContract>
) => {
  const values = { id: contract.id, ...update }
  await updateData(tx, 'contracts', 'id', values)
  const revision = await advanceMarketRevision(tx, contract)
  tx.afterCommit(() => broadcastUpdatedContract(contract.visibility, values, revision))
}

export async function runAddBountyTxn(txnData: Omit<BountyAddedTxn, 'id' | 'createdTime'>) {
  const { amount, toId } = txnData
  const pg = createSupabaseDirectClient()
  return await pg.tx(async (tx) => {
    const contract = await getBountiedQuestion(tx, toId, 403)
    const txn = await runTxn(tx, txnData)
    await writeBounty(tx, contract, {
      totalBounty: (contract.totalBounty ?? 0) + amount,
      bountyLeft: (contract.bountyLeft ?? 0) + amount,
    })
    return txn
  })
}

/** Reads, then stages the award: call it before staging anything else. */
export async function runAwardBountyTxn(
  tx: SupabaseTransaction,
  txnData: Omit<BountyAwardedTxn, 'id' | 'createdTime'>
) {
  const { amount, fromId } = txnData
  const contract = await getBountiedQuestion(tx, fromId)
  const { bountyLeft } = contract
  if (bountyLeft < amount) {
    throw new APIError(
      400,
      `Only ${formatMoneyAtMost(bountyLeft)} of this bounty is left to give, less than ${formatMoneyPrecise(amount)}`,
      { max: bountyLeft, needed: amount }
    )
  }
  const txn = await runTxn(tx, txnData)
  await writeBounty(tx, contract, { bountyLeft: bountyLeft - amount })
  return txn
}

export async function runCancelBountyTxn(
  txnData: Omit<BountyCanceledTxn, 'id' | 'createdTime'>,
  contractCloseTime?: number
) {
  const { fromId, toId } = txnData
  const pg = createSupabaseDirectClient()
  return await pg.tx(async (tx) => {
    const contract = await getBountiedQuestion(tx, fromId)
    const user = await getUser(toId, tx)
    if (!user) throw new APIError(404, `Member ${toId} not found`)

    const amount = contract.bountyLeft
    if (amount != txnData.amount) {
      throw new APIError(
        500,
        'The bounty changed while it was being given, possibly by a duplicate request.'
      )
    }
    const txn = await runTxn(tx, txnData)

    const resolutionTime = Date.now()
    const closeTime =
      !contractCloseTime || contractCloseTime > resolutionTime ? resolutionTime : contractCloseTime
    await writeBounty(tx, contract, {
      bountyLeft: 0,
      closeTime,
      isResolved: true,
      resolutionTime,
      resolverId: txn.toId,
      lastUpdatedTime: resolutionTime,
    })
    return txn
  })
}
