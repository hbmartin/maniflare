import { getNewLiquidityProvision } from 'common/add-liquidity'
import { HOUSE_LIQUIDITY_PROVIDER_ID } from 'common/antes'
import {
  Contract,
  CPMMContract,
  CPMMMultiContract,
  INDEPENDENT_LIQUIDITY_EARMARK_ENABLED,
  isMultiCpmm,
  MultiContract,
} from 'common/contract'
import { getAddLiquidityFields } from 'common/liquidity-units'
import { command } from 'shared/coordinator/commands'
import { marketKeepsLpUnits, reconcileOwnPending } from 'shared/helpers/liquidity-shares'
import { addSubsidyToOpenAnswers } from 'shared/supabase/answers'
import { createSupabaseDirectClient, SupabaseTransaction } from 'shared/supabase/init'
import { insertLiquidity } from 'shared/supabase/liquidity'
import { updateData } from 'shared/supabase/utils'
import { getContract } from 'shared/utils'
import { broadcastUpdatedAnswers, broadcastUpdatedContract } from 'shared/websockets/helpers'
import { advanceMarketRevision } from 'shared/market-revision'

// The house's subsidy for a Market, paid as trading picks up. It adds
// liquidity, so it runs in the write coordinator: each reads the Market, then
// writes in one batch.

const houseId = () => HOUSE_LIQUIDITY_PROVIDER_ID

export const addHouseSubsidy = (contractId: string, amount: number) =>
  addHouseSubsidyCommand({ contractId, amount })

export const addHouseSubsidyToAnswer = (contractId: string, answerId: string, amount: number) =>
  addHouseSubsidyToAnswerCommand({ contractId, answerId, amount })

export const addHouseSubsidyCommand = command(
  'house-subsidy',
  async ({ contractId, amount }: { contractId: string; amount: number }) => {
    const pg = createSupabaseDirectClient()
    const providerId = houseId()
    await pg.tx(async (tx) => {
      const contract = await getContract(tx, contractId)
      if (!contract) return

      if (
        INDEPENDENT_LIQUIDITY_EARMARK_ENABLED &&
        isMultiCpmm(contract) &&
        !contract.shouldAnswersSumToOne
      ) {
        // A Market resolved whole since gets none.
        if (isResolved(contract, { answers: 'none' })) return
        const answers = await addSubsidyToOpenAnswers(tx, contract.answers, amount)
        // With every answer resolved, nothing would ever pay it out.
        if (answers.length === 0) return
        const totalLiquidity = contract.totalLiquidity + amount
        await updateData(tx, 'contracts', 'id', {
          id: contractId,
          totalLiquidity,
        })
        await insertLiquidity(
          tx,
          getNewLiquidityProvision(
            providerId,
            amount,
            contract,
            undefined,
            answers.map((a) => a.id)
          )
        )
        const revision = await advanceMarketRevision(tx, contract)
        tx.afterCommit(() => {
          broadcastUpdatedContract(
            contract.visibility,
            { id: contractId, totalLiquidity },
            revision
          )
          // Open pages would otherwise count the pending subsidy as active
          // liquidity.
          broadcastUpdatedAnswers(
            contractId,
            answers.map(({ id, subsidyPool, totalLiquidity }) => ({
              id,
              subsidyPool,
              totalLiquidity,
            })),
            revision
          )
        })
        return
      }

      // A Market resolved gets none: its pools and pending liquidity have
      // paid out, and liquidity added now would wait in pending liquidity
      // that an unresolve overwrites.
      if (isResolved(contract, { answers: 'any' })) return
      const market = contract as CPMMContract | CPMMMultiContract
      // Reads first. Before it is counted in: the rows' pending brought down
      // to what the buckets hold, so this subsidy is the house's own whole.
      const keepsUnits = await marketKeepsLpUnits(tx, contractId)
      await reconcileOwnPending(tx, contractId)
      const update = {
        id: contractId,
        subsidyPool: (market.subsidyPool ?? 0) + amount,
        totalLiquidity: market.totalLiquidity + amount,
      }
      await updateData(tx, 'contracts', 'id', update)
      await insertHouseLiquidity(
        tx,
        market,
        getNewLiquidityProvision(providerId, amount, market),
        amount,
        keepsUnits
      )
      const revision = await advanceMarketRevision(tx, contract)
      tx.afterCommit(() => broadcastUpdatedContract(contract.visibility, update, revision))
    })
  }
)

export const addHouseSubsidyToAnswerCommand = command(
  'house-subsidy-answer',
  async ({
    contractId,
    answerId,
    amount,
  }: {
    contractId: string
    answerId: string
    amount: number
  }) => {
    const pg = createSupabaseDirectClient()
    await pg.tx(async (tx) => {
      const contract = await getContract(tx, contractId)
      if (!contract || !isMultiCpmm(contract)) return
      // A Market or answer resolved since gets none, as above.
      if (isResolved(contract, { answerId })) return
      const answer = contract.answers.find((a) => a.id === answerId)
      if (!answer) return
      const keepsUnits = await marketKeepsLpUnits(tx, contractId)
      await reconcileOwnPending(tx, contractId)

      // Both columns are nullable: a null counts as 0, or the sum would be
      // null and the subsidy lost.
      const answerUpdate = {
        id: answerId,
        totalLiquidity: (answer.totalLiquidity ?? 0) + amount,
        subsidyPool: (answer.subsidyPool ?? 0) + amount,
      }
      await tx.none(
        `update answers set total_liquidity = $1, subsidy_pool = $2
        where id = $3 and contract_id = $4`,
        [answerUpdate.totalLiquidity, answerUpdate.subsidyPool, answerId, contractId]
      )
      const totalLiquidity = contract.totalLiquidity + amount
      await updateData(tx, 'contracts', 'id', {
        id: contractId,
        totalLiquidity,
      })
      await insertHouseLiquidity(
        tx,
        contract,
        getNewLiquidityProvision(houseId(), amount, contract as CPMMMultiContract, answerId),
        amount,
        keepsUnits
      )
      const revision = await advanceMarketRevision(tx, contract)
      tx.afterCommit(() => {
        broadcastUpdatedContract(contract.visibility, { id: contractId, totalLiquidity }, revision)
        broadcastUpdatedAnswers(contractId, [answerUpdate], revision)
      })
    })
  }
)

// Whether the Market has resolved, or, as `scope` says, any of its answers (a
// Market whose answers sum to one resolves them together), the one answer a
// subsidy goes to, or none (an independent Market's open answers take a
// whole-market subsidy whichever others have resolved; resolving the whole
// Market leaves each answer's resolution unset, which only the Market's own
// shows).
const isResolved = (
  contract: Contract,
  scope: { answers: 'any' | 'none' } | { answerId: string }
) => {
  if (contract.resolution || contract.resolutionTime) return true
  if ('answers' in scope && scope.answers === 'none') return false
  if (!isMultiCpmm(contract)) return false
  const answerId = 'answerId' in scope ? scope.answerId : undefined
  return contract.answers.some(
    (a) => (answerId === undefined || a.id === answerId) && (a.resolution || a.resolutionTime)
  )
}

// On a Market that keeps LP shares (the switch on, or a row carrying them),
// the house's provision is its own pending liquidity, with no shares until
// the drizzle deploys it (getAddLiquidityFields), as a user's add is.
const insertHouseLiquidity = async (
  tx: SupabaseTransaction,
  contract: CPMMContract | MultiContract,
  provision: ReturnType<typeof getNewLiquidityProvision>,
  amount: number,
  keepsUnits: boolean
) => {
  await insertLiquidity(tx, {
    ...provision,
    ...getAddLiquidityFields(contract, amount, keepsUnits),
  })
}
