import { APIError, APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { isAdmin } from 'shared/helpers/auth'

export const updategroupprivacy: APIHandler<'updategroupprivacy'> = async (
  props,
  auth
) => {
  const { groupId, privacy } = props

  const pg = createSupabaseDirectClient()

  const requester = await pg.oneOrNone(
    `select * from group_members where member_id = $1 and group_id = $2`,
    [auth.uid, groupId]
  )

  const group = await pg.oneOrNone(`select * from groups where id = $1`, [
    groupId,
  ])

  if (!group) throw new APIError(404, 'Group cannot be found')

  if (requester?.role !== 'admin' && !isAdmin(auth))
    throw new APIError(
      403,
      'You do not have permission to change group privacy'
    )

  if (privacy == group.privacy_status) {
    throw new APIError(403, 'Group privacy is already set to this!')
  }

  await pg.none(`update groups set privacy_status = $1 where id = $2`, [
    privacy,
    group.id,
  ])

  return { status: 'success', message: 'Group privacy updated' }
}
