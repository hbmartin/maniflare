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
export const getContractIdFromSlug = async (
  pg: SupabaseDirectClient,
  slug?: string
) => {
  if (!slug) return undefined
  const id = await pg.oneOrNone(
    `select id from contracts where slug = $1`,
    [slug],
    (r) => r?.id as string
  )
  if (!id) throw new APIError(400, 'No contract found with that slug')
  return id
}

export const getUniqueBettorIds = async (
  contractId: string,
  pg: SupabaseDirectClient
) => {
  const res = await pg.manyOrNone(
    `
      select distinct user_id
      from contract_bets
      where contract_id = $1`,
    [contractId]
  )
  return res.map((r) => r.user_id as string)
}

export const getUniqueVoterIds = async (
  contractId: string,
  pg: SupabaseDirectClient
) => {
  return await pg.map(
    `select distinct user_id
       from votes cb
        where contract_id = $1
       `,
    [contractId],
    (r) => r.user_id
  )
}

export const getContractsDirect = async (
  contractIds: string[],
  pg: SupabaseDirectClient
) => {
  const ids = uniq(contractIds)
  if (ids.length === 0) return [] as Contract[]

  const results = await pg.multi(
    `select ${contractColumnsToSelect} from contracts
            where id in ($1:list);
            select * from answers where contract_id in ($1:list);
            `,
    [ids]
  )
  const contracts = results[0].map(convertContract)
  // Group the answers in one pass. Filtering every answer once per contract
  // is O(contracts x answers), which froze an API worker for 12 minutes on
  // 2026-11-21 when a request passed it a whole account's markets.
  const answersByContract = groupBy(
    results[1].map(convertAnswer),
    (a) => a.contractId
  )
  for (const contract of contracts) {
    if (!isMultiCpmm(contract)) continue
    const multiContract = contract as CPMMMultiContract
    multiContract.answers = sortBy(
      answersByContract[contract.id] ?? [],
      (a) => a.index
    )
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

export const getContractFollowerIds = async (
  contractId: string,
  pg: SupabaseDirectClient
) => {
  const followerIds = await pg.manyOrNone<{ follow_id: string }>(
    `select follow_id from contract_follows where contract_id = $1`,
    [contractId]
  )
  return followerIds.map((f) => f.follow_id)
}

export const getContractLikerIds = async (
  contractId: string,
  pg: SupabaseDirectClient
) => {
  const likedUserIds = await pg.manyOrNone<{ user_id: string }>(
    `select user_id from user_reactions
               where content_id = $1
               and content_type = 'contract'`,
    [contractId]
  )
  return likedUserIds.map((r) => r.user_id)
}

export const getContractGroupMemberIds = async (
  contractId: string,
  pg: SupabaseDirectClient
) => {
  const contractGroups = await pg.manyOrNone(
    `select distinct group_id  from group_contracts
                where contract_id = $1`,
    [contractId]
  )
  const groupIds = contractGroups.map((cg) => cg.group_id)

  if (groupIds.length === 0) return []
  const contractGroupMemberIds = await pg.manyOrNone<{ member_id: string }>(
    `select distinct member_id from group_members
                where group_id in ($1:list)`,
    [groupIds]
  )
  return contractGroupMemberIds.map((r) => r.member_id)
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

export const getUsersWithAccessToContract = async (
  contract: Contract,
  pg: SupabaseDirectClient
): Promise<string[]> => {
  return await pg.map(
    `
    select member_id FROM group_members
    JOIN group_contracts ON group_members.group_id = group_contracts.group_id
    WHERE group_contracts.contract_id = $1
    `,
    [contract.id],
    (row: { member_id: string }) => row.member_id
  )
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
    await pg.one<Row<'contracts'>>(
      updateDataQuery('contracts', 'id', fullUpdate)
    )
  )
  log('updated contract', update)
  const updatedValues = mapValues(
    fullUpdate,
    (_, k) => newContract[k as keyof Contract] ?? null
  ) as any
  if (options?.broadcast !== false) {
    broadcastUpdatedContract(newContract.visibility, updatedValues)
  }
  return newContract
}

export const updateContractNativeColumns = async (
  pg: SupabaseDirectClient,
  contractId: string,
  updated: Partial<Row<'contracts'>>
) => {
  const fullUpdate = { ...updated, id: contractId }
  const newContract = convertContract(
    await update(pg, 'contracts', 'id', fullUpdate)
  )
  log('updated contract native columns', updated)
  const updatedValues = Object.fromEntries(
    Object.keys(fullUpdate).map((k) => {
      const camelKey = camelCase(k)
      return [camelKey, newContract[camelKey as keyof Contract] ?? null]
    })
  ) as Partial<Contract> & { id: string }
  broadcastUpdatedContract(newContract.visibility, updatedValues)
  return newContract
}

/**
 * SQL that holds for a market open to trading for a while yet: listed,
 * unresolved, and closing more than ten minutes after `now`, or never.
 */
export const isValidContractSql = (alias: string, now = Date.now()) =>
  `(${alias}.resolution_time is null
    and ${alias}.visibility = 'public'
    and (${alias}.close_time > ${
    now + 10 * 60 * 1000
  } or ${alias}.close_time is null))`
