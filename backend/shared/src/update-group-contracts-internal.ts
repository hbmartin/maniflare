import { Contract } from 'common/contract'
import {
  GroupResponse,
  UNRANKED_GROUP_ID,
  UNSUBSIDIZED_GROUP_ID,
} from 'common/group'
import { SupabaseDirectClient } from './supabase/init'
import { recordContractEdit } from 'shared/record-contract-edit'
import { trackPublicEvent } from 'shared/analytics'
import { GroupMember } from 'common/group-member'
import { uniq } from 'lodash'

import { onceCommitted } from './db/client'
import { updateContract } from './supabase/contracts'
import { FieldVal, updateData } from './supabase/utils'
import { broadcastUpdatedContract } from './websockets/helpers'
import { UserRole } from 'common/user'

export async function addGroupToContract(
  pg: SupabaseDirectClient,
  contract: Contract,
  group: { id: string; slug: string },
  userId?: string
) {
  // Some callers build the group object from untyped queries — a missing
  // slug would otherwise append a json null to the contract's groupSlugs,
  // breaking blocked-topic filtering.
  let slug = group.slug
  if (!slug) {
    slug = await pg.one(
      `select slug from groups where id = $1`,
      [group.id],
      (r) => r.slug
    )
  }
  const linked = `select 1 from group_contracts
    where contract_id = $1 and group_id = $2`
  if (await pg.oneOrNone(linked, [contract.id, group.id])) return
  const stored = await pg.oneOrNone<{ group_slugs: unknown }>(
    `select data -> '$.groupSlugs' as group_slugs from contracts where id = $1`,
    [contract.id]
  )
  const slugsBefore = parseSlugs(stored?.group_slugs)
  const flags = {
    ...(group.id === UNRANKED_GROUP_ID && { isRanked: false }),
    ...(group.id === UNSUBSIDIZED_GROUP_ID && { isSubsidized: false }),
  }
  const lastUpdatedTime = Date.now()
  // The slug is appended once: a concurrent add of the same Topic, landing
  // between the read and this batch, aborts it (DbError 23514). The writes
  // are staged, not returned, so this works in a strict transaction too, as
  // when creating a market in the write coordinator.
  await pg.txIf(async (tx) => {
    tx.assert(linked, [contract.id, group.id])
    await tx.none(
      `insert into group_contracts (contract_id, group_id) values ($1, $2)`,
      [contract.id, group.id]
    )
    await updateData(tx, 'contracts', 'id', {
      id: contract.id,
      groupSlugs: FieldVal.arrayConcat(slug),
      lastUpdatedTime,
      ...flags,
    })
    onceCommitted(tx, () =>
      broadcastUpdatedContract(contract.visibility, {
        id: contract.id,
        groupSlugs: uniq([...slugsBefore, slug]),
        lastUpdatedTime,
        ...flags,
      })
    )
  })

  if (userId && group.id === UNRANKED_GROUP_ID)
    await recordContractEdit(contract, userId, ['isRanked'])
  if (userId && group.id === UNSUBSIDIZED_GROUP_ID)
    await recordContractEdit(contract, userId, ['isSubsidized'])

  await trackPublicEvent(userId ?? contract.creatorId, 'add market to topic', {
    contractId: contract.id,
    groupSlug: group.slug,
    inCreateMarket: !userId,
  })
}

export async function removeGroupFromContract(
  pg: SupabaseDirectClient,
  contract: Contract,
  group: { id: string; slug: string },
  userId: string
) {
  // delete from group_contracts table
  await pg.none(
    `delete from group_contracts where contract_id = $1 and group_id = $2`,
    [contract.id, group.id]
  )

  await updateContract(pg, contract.id, {
    groupSlugs: FieldVal.arrayRemove(group.slug),
    lastUpdatedTime: Date.now(),
  })

  if (group.id === UNRANKED_GROUP_ID) {
    await updateContract(pg, contract.id, {
      isRanked: true,
    })
    await recordContractEdit(contract, userId, ['isRanked'])
  }
  if (group.id === UNSUBSIDIZED_GROUP_ID) {
    await updateContract(pg, contract.id, {
      isSubsidized: true,
    })
    await recordContractEdit(contract, userId, ['isSubsidized'])
  }
  await trackPublicEvent(userId, 'remove market from topic', {
    contractId: contract.id,
    groupSlug: group.slug,
  })
}

export function canUserAddGroupToMarket(props: {
  userId: string
  userRole: UserRole | null
  group: GroupResponse
  contract?: Contract
  membership?: GroupMember
}) {
  const { userId, userRole, group, contract, membership } = props

  const isMarketCreator = !contract || contract.creatorId === userId
  const isManifoldAdmin = userRole === 'admin'
  const trustworthy = userRole === 'mod'

  const isMember = membership != undefined
  const isAdminOrMod =
    membership?.role === 'admin' || membership?.role === 'moderator'

  return (
    isManifoldAdmin ||
    isAdminOrMod ||
    trustworthy ||
    isMarketCreator ||
    (group.privacy_status === 'curated' && isMember)
  )
}

/** A contract's stored groupSlugs, read as JSON text. */
const parseSlugs = (value: unknown): string[] => {
  const slugs = typeof value === 'string' ? JSON.parse(value) : value
  return Array.isArray(slugs)
    ? slugs.filter((s): s is string => typeof s === 'string')
    : []
}
