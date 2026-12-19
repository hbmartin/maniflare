import { APIError, APIHandler } from 'api/helpers/endpoint'
import { onlyUsersWhoCanPerformAction } from 'api/helpers/rate-limit'
import { Answer } from 'common/answer'
import { priceInputs } from 'common/api/answer-resolution'
import { getCpmmProbability } from 'common/calculate-cpmm'
import { Contract, MINUTES_ALLOWED_TO_UNRESOLVE, isMultiCpmm } from 'common/contract'
import { convertTxn } from 'common/db/convert'
import { ContractOldResolutionPayoutTxn, ContractUndoOldResolutionPayoutTxn } from 'common/txn'
import { removeUndefinedProps } from 'common/util/object'
import { MINUTE_MS } from 'common/util/time'
import { trackPublicEvent } from 'shared/analytics'
import { assertManaMarket } from 'shared/helpers/mana-market'
import {
  bulkUpdateContractMetricsQuery,
  getContractMetricsForContract,
} from 'shared/helpers/user-contract-metrics'
import { recordContractEdit } from 'shared/record-contract-edit'
import { getResolutionEditKey, getUndoneResolutionEditKey } from 'shared/resolution-edit-key'
import {
  checkForNegativeBalancesAndPayouts,
  nextResolutionRevision,
} from 'shared/resolve-market-helpers'
import { createSupabaseDirectClient, pgp, SupabaseTransaction } from 'shared/supabase/init'
import {
  broadcastUserUpdates,
  bulkIncrementBalancesQuery,
  projectBalances,
} from 'shared/supabase/users'
import { bulkInsertQuery, FieldVal, updateDataQuery } from 'shared/supabase/utils'
import { txnToRow } from 'shared/txn/run-txn'
import { getContract, getUser, log } from 'shared/utils'
import { broadcastUpdatedAnswers, broadcastUpdatedContract } from 'shared/websockets/helpers'
import { marketRevisionQuery, nextMarketRevision } from 'shared/market-revision'

const TXNS_PR_MERGED_ON = 1675693800000 // #PR 1476

// The contract edit a resolution recorded: the market as it found it.
type ResolutionEdit = {
  id: number
  subsidyPool: number | null
  answers: Partial<Answer>[] | null
}

// The contract edit recorded by the resolution being undone, which holds the
// pending subsidy that resolution took: the market's pool, and each answer's
// own. Only that edit says what to put back. A resolution records it in its
// own batch, under a key that names it and that no other edit holds
// (getResolutionEditKey), and that is the edit looked up here. Without one,
// nothing says what to put back, and nothing is undone.
const getResolutionEdit = async (
  pg: SupabaseTransaction,
  contractId: string,
  resolutionTime: number,
  answerId: string | undefined
): Promise<ResolutionEdit> => {
  const edits = await pg.manyOrNone<{
    id: number
    subsidy_pool: number | null
    answers: string | null
  }>(
    `select id,
      data ->> '$.subsidyPool' as subsidy_pool,
      case when json_type(data, '$.answers') = 'array'
        then data -> '$.answers' end as answers
    from contract_edits
    where contract_id = $1
      and idempotency_key = $2
    limit 2`,
    [contractId, getResolutionEditKey(answerId, resolutionTime)]
  )
  if (edits.length !== 1)
    throw new APIError(
      403,
      `This ${
        answerId ? 'answer' : 'market'
      } has no record of what its resolution paid out, so it can't be unresolved.`
    )
  const [edit] = edits
  return {
    id: edit.id,
    subsidyPool: edit.subsidy_pool,
    answers: edit.answers ? JSON.parse(edit.answers) : null,
  }
}

// A payout already taken back by an earlier unresolve.
const PAYOUT_NOT_REVERTED = `
  coalesce(txns.data ->> '$.data.reverted', 0) = 0
  and not exists (
    select 1 from txns undo
    where undo.category = 'CONTRACT_UNDO_RESOLUTION_PAYOUT'
      and undo.to_id = $1
      and undo.data ->> '$.data.revertsTxnId' = txns.id
  )`

// The payouts of the resolution being undone, to take back: those it stamped
// with its resolutionTime, in the batch that recorded its edit. All of them,
// and possibly none. Every payout still standing for the answer or market has
// to be one of them: one that isn't is another resolution's that was never
// undone, and what the edit says to put back is not what these payouts paid
// out.
const getPayoutsToUndo = async (
  pg: SupabaseTransaction,
  contractId: string,
  resolutionTime: number,
  answerId: string | undefined
) => {
  const standing = await pg.map(
    `select *,
      coalesce(data ->> '$.data.resolutionTime' = $2, 0) as stamped
    from txns
    where category = 'CONTRACT_RESOLUTION_PAYOUT'
      and from_type = 'CONTRACT'
      and from_id = $1
      and ($3 is null or data ->> '$.data.answerId' = $3)
      and ${PAYOUT_NOT_REVERTED}`,
    [contractId, resolutionTime, answerId ?? null],
    (r) => ({
      stamped: r.stamped === 1,
      txn: convertTxn(r) as ContractOldResolutionPayoutTxn,
    })
  )
  if (!standing.every((payout) => payout.stamped))
    throw new APIError(
      403,
      `Payouts of another resolution of this ${
        answerId ? 'answer' : 'market'
      } are still standing, so this one can't be unresolved.`
    )
  return standing.map((payout) => payout.txn)
}

const positiveOrZero = (amount: number | null | undefined) =>
  amount != null && Number.isFinite(amount) && amount > 0 ? amount : 0

export const unresolve: APIHandler<'unresolve'> = onlyUsersWhoCanPerformAction(
  'resolveMarket',
  async (props, auth, request) => unresolveMain(props, auth, request)
)

// In the write coordinator, so nothing resolves or trades on the market
// between the read and the writes.
export const unresolveMain: APIHandler<'unresolve'> = async (props, auth) => {
  const { contractId, answerId } = props
  const pg = createSupabaseDirectClient()
  const result = await pg.tx((tx) => unresolveInTransaction(tx, contractId, answerId, auth.uid))

  if (result.answerUpdates.length > 0) {
    broadcastUpdatedAnswers(contractId, result.answerUpdates, result.revision)
  }
  broadcastUpdatedContract(
    result.visibility,
    { id: contractId, ...result.contractWebsocketUpdates },
    result.revision
  )
  broadcastUserUpdates(result.userUpdates)

  await trackPublicEvent(auth.uid, 'unresolve market', {
    contractId,
  })

  return {
    success: result.success,
    answerUpdates: result.answerUpdates,
    contractWebsocketUpdates: result.contractWebsocketUpdates,
    visibility: result.visibility,
  }
}

const unresolveInTransaction = async (
  tx: SupabaseTransaction,
  contractId: string,
  answerId: string | undefined,
  userId: string
) => {
  const contract = await getContract(tx, contractId)
  if (!contract) throw new APIError(404, `Market ${contractId} not found`)

  // A deleted market's page is unreachable, so unresolving one strands it
  // closed-and-unresolved with no way for the creator to resolve it again.
  if (contract.deleted) throw new APIError(403, 'Deleted markets cannot be unresolved')

  const { resolutionTime, isMod } = await verifyUserCanUnresolve(tx, contract, userId, answerId)

  const undoResult = await undoResolution(tx, contract, userId, isMod, resolutionTime, answerId)

  return {
    success: true as const,
    answerUpdates: undoResult.answerUpdates,
    contractWebsocketUpdates: undoResult.contractWebsocketUpdates,
    userUpdates: undoResult.userUpdates,
    revision: undoResult.revision,
    visibility: contract.visibility,
  }
}

const verifyUserCanUnresolve = async (
  pg: SupabaseTransaction,
  contract: Contract,
  userId: string,
  answerId?: string
) => {
  const user = await getUser(userId, pg)
  if (!user) throw new APIError(404, "We couldn't find you. Sign in again.")
  const isMod = !!user.role
  if (user.userDeleted) throw new APIError(403, 'Your profile has been deleted')

  assertManaMarket(contract)
  if ('isSpicePayout' in contract && contract.isSpicePayout === true)
    throw new APIError(400, 'Payouts in a legacy currency cannot be reversed')

  const { creatorId, mechanism } = contract

  let resolutionTime: number
  // Whole-market-only unresolve for binary and LINKED multi — the mirror of the routing gate
  // in resolve-market.ts. If cpmm-multi-2 per-answer NO resolution of linked answers ships
  // (reserved — see the CPMMMulti doc comment in common/src/contract.ts), this relaxes too.
  if (mechanism === 'cpmm-1' || (isMultiCpmm(contract) && contract.shouldAnswersSumToOne)) {
    if (answerId !== undefined) {
      throw new APIError(400, `Specifying answerId is not allowed for unresolving this market`)
    }
    if (!contract.isResolved || !contract.resolutionTime)
      throw new APIError(400, 'This market is not resolved')

    resolutionTime = contract.resolutionTime
  } else {
    // Is independent multi.
    if (!isMultiCpmm(contract))
      throw new APIError(400, 'Only a multiple choice market can be unresolved without an answerId')

    if (!answerId) {
      throw new APIError(400, `answerId is required for a market whose answers resolve separately`)
    }

    // Authorization, payout reversal and metrics are all scoped to this
    // contract, so the answer must belong to it too. Deliberately does not
    // distinguish "no such answer on this contract" from "not resolved", so
    // this can't be used to probe other contracts' answers.
    const answer = contract.answers.find((a) => a.id === answerId)
    if (!answer?.resolutionTime) throw new APIError(400, `Answer ${answerId} is not resolved`)

    resolutionTime = answer.resolutionTime
  }

  if (resolutionTime < TXNS_PR_MERGED_ON)
    throw new APIError(400, `This market was resolved before resolutions could be undone.`)

  if (
    !isMod &&
    creatorId === userId &&
    resolutionTime < Date.now() - MINUTES_ALLOWED_TO_UNRESOLVE * MINUTE_MS
  ) {
    throw new APIError(
      400,
      `This ${
        answerId ? 'answer' : 'market'
      } was resolved more than ${MINUTES_ALLOWED_TO_UNRESOLVE} minutes ago.`
    )
  }

  if (creatorId === userId && !isMod) {
    // Check if last resolution was by admin or mod, and if so, don't allow unresolution
    const lastResolution = await pg.oneOrNone(
      `select *
         from audit_events
         where contract_id = $1
           and name = 'resolve market'
         order by created_time desc
         limit 1`,
      [contract.id]
    )
    if (lastResolution && lastResolution.user_id !== userId) {
      throw new APIError(400, 'A Mod resolved this market last, so only a Mod can unresolve it.')
    }
  }

  if (creatorId !== userId && !isMod)
    throw new APIError(403, "Only the market's creator or a Mod can unresolve it.")

  return { resolutionTime, isMod }
}

// An answer's probability from its pools.
const poolProb = (a: Answer) => getCpmmProbability({ YES: a.poolYes, NO: a.poolNo }, a.p ?? 0.5)

const undoResolution = async (
  pg: SupabaseTransaction,
  contract: Contract,
  userId: string,
  isMod: boolean,
  // Of the resolution being undone: the answer's, or the market's.
  resolutionTime: number,
  answerId?: string
) => {
  const contractId = contract.id

  // Reads first; each refuses before anything is written.
  const edit = await getResolutionEdit(pg, contractId, resolutionTime, answerId)
  const manaTxns = await getPayoutsToUndo(pg, contractId, resolutionTime, answerId)
  log('Reverting mana txns ' + manaTxns.length)
  const undone = manaTxns.map(getUndoOldContractPayout)
  const balanceUpdates = undone.map((u) => u.balanceUpdate)
  const userUpdates = await projectBalances(pg, balanceUpdates)
  if (!isMod) checkForNegativeBalancesAndPayouts(userUpdates, balanceUpdates)

  const contractMetrics = await getContractMetricsForContract(
    pg,
    contract.id,
    answerId ? [answerId] : null
  )
  // A cpmm-multi-1 answer's probability is restored from its last bet, and
  // from its pool where it has none.
  const isV2 = contract.mechanism === 'cpmm-multi-2'
  const lastBetProbs =
    isMultiCpmm(contract) && !isV2
      ? Object.fromEntries(
          await pg.map(
            `select answer_id, prob_after from (
              select answer_id, prob_after, row_number() over (
                partition by answer_id order by created_time desc, rowid desc
              ) as n
              from contract_bets
              where contract_id = $1 ${answerId ? 'and answer_id = $2' : ''}
            ) where n = 1`,
            [contractId, answerId],
            (r: { answer_id: string; prob_after: number | null }) =>
              [r.answer_id, r.prob_after] as const
          )
        )
      : {}

  // As resolveMarketHelper counted them when it split the market's pool.
  const openAnswerIds = (edit.answers ?? []).flatMap((a) =>
    a.id && !a.resolutionTime ? [a.id] : []
  )
  const marketResolved = !!(contract.isResolved || contract.resolutionTime)
  // What goes back into the market's pending subsidy pool: what the
  // resolution being undone took of it and paid out, now that those payouts
  // have been taken back. A whole market (binary, linked) took all of it. One
  // answer of an independent market took an equal share with the answers open
  // then (resolveMarketHelper), and gets that share back whether or not the
  // market has resolved since.
  const marketPoolRestored =
    answerId === undefined
      ? positiveOrZero(edit.subsidyPool)
      : openAnswerIds.includes(answerId)
        ? positiveOrZero((edit.subsidyPool ?? 0) / openAnswerIds.length)
        : 0
  // Added to what the pool holds, not written over it: the resolution left
  // it empty, so anything there now came in since (a house subsidy does not
  // check that the market is open).
  const subsidyPoolUpdate = {
    lastUpdatedTime: Date.now(),
    ...(marketPoolRestored > 0
      ? {
          subsidyPool:
            ('subsidyPool' in contract ? (contract.subsidyPool ?? 0) : 0) + marketPoolRestored,
        }
      : {}),
  }
  const cleared = [
    'resolutionTime',
    'resolverId',
    'resolution',
    'resolutions',
    'resolutionProbability',
  ] as const
  const reopened = removeUndefinedProps({
    isResolved: false,
    closeTime: Date.now(),
    prob:
      contract.mechanism === 'cpmm-1' ? getCpmmProbability(contract.pool, contract.p) : undefined,
    ...subsidyPoolUpdate,
  })
  const contractUpdate = marketResolved
    ? {
        ...reopened,
        ...Object.fromEntries(cleared.map((k) => [k, FieldVal.delete()])),
      }
    : subsidyPoolUpdate
  // What open pages are told: with null for a field removed, as a page merges
  // the message into the market it holds, and would keep a resolution the
  // message only left out.
  const contractWebsocketUpdates: Partial<Contract> = marketResolved
    ? {
        ...reopened,
        ...(Object.fromEntries(cleared.map((k) => [k, null])) as object),
      }
    : subsidyPoolUpdate

  const metricUpdates = contractMetrics.map((metric) => ({
    ...metric,
    profit: metric.previousProfit ?? metric.profit,
  }))

  // Each answer the resolution closed, open again, with the pending subsidy
  // the resolution took from it (from the edit it recorded) added to what it
  // holds as for the market's. Resolution leaves the pools as they were.
  const editSubsidy = (id: string) =>
    positiveOrZero(edit.answers?.find((a) => a.id === id)?.subsidyPool)
  // Written with the unresolve, and sent with each of its broadcasts.
  const revision = nextMarketRevision(contract)
  let answerUpdates: (Partial<Answer> & { id: string })[] = []
  if (isMultiCpmm(contract)) {
    const reopenedAnswers = answerId
      ? contract.answers.filter((a) => a.id === answerId)
      : contract.answers
    answerUpdates = reopenedAnswers.map((a) => ({
      id: a.id,
      prob: isV2 ? poolProb(a) : (lastBetProbs[a.id] ?? (answerId ? 0.5 : poolProb(a))),
      // Sent, not written: the pools stay as they were.
      ...priceInputs(a),
      subsidyPool: (a.subsidyPool ?? 0) + editSubsidy(a.id),
      // Explicit nulls are required so websocket merge can clear old values.
      resolution: null as any,
      resolutionTime: null as any,
      resolutionProbability: null as any,
      resolverId: null as any,
      resolutionRevision: nextResolutionRevision(a),
    }))
  }

  await pg.multi(
    [
      bulkIncrementBalancesQuery(balanceUpdates),
      bulkInsertQuery(
        'txns',
        undone.map((u) => txnToRow(u.txn)),
        false
      ),
      // The edit has been used: no later resolution can be taken for this one
      // (getResolutionEditKey).
      pgp.as.format(`update contract_edits set idempotency_key = $2 where id = $1`, [
        edit.id,
        getUndoneResolutionEditKey(getResolutionEditKey(answerId, resolutionTime), edit.id),
      ]),
      updateDataQuery(
        'contracts',
        'id',
        { id: contractId, ...contractUpdate },
        { returning: false }
      ),
      bulkUpdateContractMetricsQuery(metricUpdates),
      marketRevisionQuery(contractId, revision),
      ...answerUpdates.map((u) =>
        pgp.as.format(
          `update answers set
            ${answerId ? 'resolution = null,' : ''}
            resolution_time = null,
            resolver_id = null,
            resolution_probability = null,
            resolution_revision = $(resolutionRevision),
            prob = $(prob),
            subsidy_pool = $(subsidyPool)
          where id = $(id) and contract_id = $(contractId)`,
          { ...u, contractId }
        )
      ),
    ].join(';\n')
  )
  if (marketResolved)
    await recordContractEdit(contract, userId, Object.keys(contractUpdate), undefined, pg)

  log('updated contract')
  return { answerUpdates, contractWebsocketUpdates, userUpdates, revision }
}

function getUndoOldContractPayout(txnData: ContractOldResolutionPayoutTxn) {
  const { amount, toId, data, fromId, id, token } = txnData
  const { deposit } = data ?? {}

  const balanceUpdate = {
    balance: -amount,
    totalDeposits: -(deposit ?? 0),
    id: toId,
  }

  const txn: Omit<ContractUndoOldResolutionPayoutTxn, 'id' | 'createdTime'> = {
    amount: amount,
    toId: fromId,
    fromType: 'USER',
    fromId: toId,
    toType: 'CONTRACT',
    category: 'CONTRACT_UNDO_RESOLUTION_PAYOUT',
    token,
    description: `Undo contract resolution payout from contract ${fromId}`,
    data: { revertsTxnId: id },
  }
  return { balanceUpdate, txn }
}
