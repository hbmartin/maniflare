import { Contract } from 'common/contract'
import { GroupResponse } from 'common/group'
import { SupabaseDirectClient } from './supabase/init'
import {
  UNRANKED_GROUP_ID,
  UNSUBSIDIZED_GROUP_ID,
} from 'common/supabase/groups'
import { recordContractEdit } from 'shared/record-contract-edit'
import { trackPublicEvent } from 'shared/analytics'
import { GroupMember } from 'common/group-member'
import { updateContract } from './supabase/contracts'
import { FieldVal } from './supabase/utils'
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
  // The slug is appended once: a concurrent add of the same Topic, landing
  // between the read and this batch, aborts it (DbError 23514).
  await pg.txIf(async (tx) => {
    tx.assert(linked, [contract.id, group.id])
    await tx.none(
      `insert into group_contracts (contract_id, group_id) values ($1, $2)`,
      [contract.id, group.id]
    )
    await updateContract(tx, contract.id, {
      groupSlugs: FieldVal.arrayConcat(slug),
      lastUpdatedTime: Date.now(),
      ...(group.id === UNRANKED_GROUP_ID && { isRanked: false }),
      ...(group.id === UNSUBSIDIZED_GROUP_ID && { isSubsidized: false }),
    })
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
