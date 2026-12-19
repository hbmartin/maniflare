import { convertAnswer, convertContract } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { APIError } from 'common/api/utils'
import {
  Contract,
  CPMMMultiContract,
  isMultiCpmm,
  nativeContractColumnsArray,
} from 'common/contract'
import { camelCase, groupBy, mapValues, sortBy, uniq } from 'lodash'
import { SupabaseDirectClient } from 'shared/supabase/init'
import { contractColumnsToSelect, log } from 'shared/utils'
import { broadcastUpdatedContract } from 'shared/websockets/helpers'
import { DataUpdate, update, updateDataQuery } from './utils'
import { as } from 'shared/db/format'
// used for API to allow slug as param
export const getContractIdFromSlug = async (pg: SupabaseDirectClient, slug?: string) => {
  if (!slug) return undefined
  const id = await pg.oneOrNone(
    `select id from contracts where slug = $1`,
    [slug],
    (r) => r?.id as string
  )
  if (!id) throw new APIError(400, 'No market found with that slug')
  return id
}

export const getUniqueBettorIds = async (contractId: string, pg: SupabaseDirectClient) => {
  const res = await pg.manyOrNone(
    `
      select distinct user_id
      from contract_bets
      where contract_id = $1`,
    [contractId]
  )
  return res.map((r) => r.user_id as string)
}

// The Members still waiting on a market's resolution: those holding shares
// in an outcome that hasn't settled. That is the market's own Position on a
// yes/no or numeric market, and each answer not yet resolved on a market of
// answers, whose resolved answers have paid out. The condition reads the
// metric as `m`, its market as `c` and its answer, left joined, as `a`.
export const WAITING_HOLDER_CONDITION = `m.has_shares = 1
    and (
      (m.answer_id is null and c.mechanism not like 'cpmm-multi%')
      or (m.answer_id is not null and a.resolution_time is null)
    )`

export const WAITING_HOLDERS_SQL = `
  select count(distinct m.user_id) as count
  from user_contract_metrics m
  join contracts c on c.id = m.contract_id
  left join answers a on a.id = m.answer_id
  where m.contract_id = $1 and ${WAITING_HOLDER_CONDITION}`

export const getWaitingHolderCount = async (contractId: string, pg: SupabaseDirectClient) =>
  await pg.one(WAITING_HOLDERS_SQL, [contractId], (r: { count: number }) => Number(r.count))

export const getContractsDirect = async (contractIds: string[], pg: SupabaseDirectClient) => {
  const ids = uniq(contractIds)
  if (ids.length === 0) return [] as Contract[]

  const results = await pg.multi(
    `select ${contractColumnsToSelect} from contracts
            where id in ($1:list);
            select * from answers where contract_id in ($1:list);
            `,
    [ids]
  )
  return withTableAnswers(results[0].map(convertContract), results[1])
}

/**
 * Gives each multiple-choice market its answers, read from their table in
 * the same batch as the markets, and the revision they were read at
 * (Contract.answersRevision): the market's own. A market's stored copy of
 * its answers can be older than its revision, so only a read like this one
 * sets it.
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
  }
  return contracts
}

export const getUniqueBettorIdsForAnswer = async (
  contractId: string,
  answerId: string,
  pg: SupabaseDirectClient
) => {
  const res = await pg.manyOrNone(
    `select distinct user_id
      from contract_bets
      where contract_id = $1
      and answer_id = $2
      and coalesce(is_redemption, 0) = 0`,
    [contractId, answerId]
  )
  return res.map((r) => r.user_id as string)
}

export const isContractNonPredictive = (contract: Contract) => {
  const isStonk = contract.outcomeType === 'STONK'
  if (isStonk) return true

  const questionIncludesDailyCoinflip =
    (contract.question.trim().toLowerCase().includes('coin') &&
      contract.question.trim().toLowerCase().includes('flip')) ||
    contract.question.trim().toLowerCase().includes('Daily 4 sided dice roll')
  return questionIncludesDailyCoinflip
}

export const getContractPrivacyWhereSQLFilter = (
  uid: string | undefined,
  contractIdString: string,
  creatorId?: string
) => {
  const id = as.text(uid)
  const otherVisibilitySQL = `
  OR (visibility = 'unlisted'
    AND (
     creator_id = ${id}
     OR exists(select 1 from users where id = ${id} and role = 'admin')
     OR exists(
         select 1 from contract_bets where contract_id = ${contractIdString} and user_id = ${id})
     ))`
  return !!creatorId && !!uid && creatorId === uid
    ? ''
    : `(visibility = 'public' ${uid ? otherVisibilitySQL : ''})`
}

export const updateContract = async (
  pg: SupabaseDirectClient,
  contractId: string,
  // TODO: can't figure out how to exclude native columns from DataUpdate
  update: DataUpdate<'contracts'>,
  options?: {
    // Pass false inside a transaction that may be retried, and broadcast the
    // updated fields of the returned contract once it has committed (see
    // AnswerWriteOptions in ./answers.ts).
    broadcast?: boolean
  }
) => {
  if (Object.keys(update).some((k) => nativeContractColumnsArray.includes(k))) {
    throw new APIError(500, 'Cannot update native columns via data update')
  }
  const fullUpdate = { ...update, id: contractId }
  const newContract = convertContract(
    await pg.one<Row<'contracts'>>(updateDataQuery('contracts', 'id', fullUpdate))
  )
  log('updated contract', update)
  const updatedValues = mapValues(
    fullUpdate,
    (_, k) => newContract[k as keyof Contract] ?? null
  ) as any
  // A data update outside the write coordinator, which leaves the market
  // revision alone: its broadcast always applies.
  if (options?.broadcast !== false) {
    broadcastUpdatedContract(newContract.visibility, updatedValues, undefined)
  }
  return newContract
}

export const updateContractNativeColumns = async (
  pg: SupabaseDirectClient,
  contractId: string,
  updated: Partial<Row<'contracts'>>
) => {
  const fullUpdate = { ...updated, id: contractId }
  const newContract = convertContract(await update(pg, 'contracts', 'id', fullUpdate))
  log('updated contract native columns', updated)
  const updatedValues = Object.fromEntries(
    Object.keys(fullUpdate).map((k) => {
      const camelKey = camelCase(k)
      return [camelKey, newContract[camelKey as keyof Contract] ?? null]
    })
  ) as Partial<Contract> & { id: string }
  broadcastUpdatedContract(newContract.visibility, updatedValues, undefined)
  return newContract
}

/**
 * SQL that holds for a market open to trading for a while yet: listed,
 * unresolved, and closing more than ten minutes after `now`, or never.
 */
export const isValidContractSql = (alias: string, now = Date.now()) =>
  `(${alias}.resolution_time is null
    and ${alias}.visibility = 'public'
    and (${alias}.close_time > ${now + 10 * 60 * 1000} or ${alias}.close_time is null))`
