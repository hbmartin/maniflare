import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError, APIHandler } from './helpers/endpoint'

export const getuserisgroupmember: APIHandler<'getuserisgroupmember'> = async (
  props,
  auth
) => {
  const { groupSlug } = props
  if (!auth.uid) {
    return { isGroupMember: false }
  }
  const pg = createSupabaseDirectClient()
  const group = await pg.oneOrNone<{ id: string }>(
    'select id from groups where slug = $1',
    [groupSlug]
  )
  if (!group) throw new APIError(404, 'Group not found')
  const isGroupMember = await pg.one(
    `select exists(
        select 1 from group_members
        where group_id = $1
        and member_id = $2) as is_member`,
    [group.id, auth.uid],
    (r: { is_member: number }) => !!r.is_member
  )
  return { isGroupMember }
}
