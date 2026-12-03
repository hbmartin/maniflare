import { MAX_GROUPS_PER_MARKET } from 'common/group'
import {
  UNRANKED_GROUP_ID,
  UNSUBSIDIZED_GROUP_ID,
} from 'common/supabase/groups'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { from, renderSql, select, where } from 'shared/supabase/sql-builder'
import {
  addGroupToContract,
  canUserAddGroupToMarket,
  removeGroupFromContract,
} from 'shared/update-group-contracts-internal'
import { getContract } from 'shared/utils'
import { DbError } from 'shared/db/client'
import { APIError, type APIHandler } from './helpers/endpoint'
import { onlyUsersWhoCanPerformAction } from './helpers/rate-limit'
import { isAdmin, isMod } from 'shared/helpers/auth'

export const addOrRemoveTopicFromContract: APIHandler<'market/:contractId/group'> =
  onlyUsersWhoCanPerformAction('addTopic', async (props, auth) => {
    const { contractId, groupId, remove } = props

    const pg = createSupabaseDirectClient()

    const membership = await pg.oneOrNone(
      `select * from group_members where member_id = $1 and group_id = $2`,
      [auth.uid, groupId]
    )

    const group = await pg.oneOrNone(`select * from groups where id = $1`, [
      groupId,
    ])

    const contract = await getContract(pg, contractId)

    if (!group) throw new APIError(404, 'Group cannot be found')
    if (!contract) throw new APIError(404, 'Contract cannot be found')

    const { count: existingCount } = await pg.one(
      renderSql(
        select('count(*) as count'),
        from('group_contracts'),
        where('contract_id = ${contractId}', { contractId })
      )
    )

    if (
      !remove &&
      (existingCount ?? 0) > MAX_GROUPS_PER_MARKET &&
      !isMod(auth) &&
      !isAdmin(auth) &&
      ![UNSUBSIDIZED_GROUP_ID, UNRANKED_GROUP_ID].includes(groupId)
    ) {
      throw new APIError(
        403,
        `A question can only have up to ${MAX_GROUPS_PER_MARKET} topic tags.`
      )
    }

    const canUpdate = canUserAddGroupToMarket({
      userId: auth.uid,
      userRole: auth.role,
      group,
      contract,
      membership,
    })

    if (!canUpdate) {
      throw new APIError(403, 'Permission denied')
    }

    if (remove) {
      await removeGroupFromContract(pg, contract, group, auth.uid)
    } else {
      await addGroupToContract(pg, contract, group, auth.uid).catch((e) => {
        // Someone else added it first: the Market is in the Topic.
        if (!(e instanceof DbError && e.code === '23514')) throw e
      })
    }

    return { success: true }
  })
