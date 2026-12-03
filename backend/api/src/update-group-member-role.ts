import { APIError, APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { isAdmin, isMod } from 'shared/helpers/auth'

export const updatememberrole: APIHandler<'updatememberrole'> = async (
  props,
  auth
) => {
  const { groupId, memberId, role } = props

  const db = createSupabaseDirectClient()

  return db.tx(async (tx) => {
    const affectedMember = await tx.oneOrNone(
      'select * from group_members where member_id = $1 and group_id = $2',
      [memberId, groupId]
    )

    const group = await tx.oneOrNone('select * from groups where id = $1', [
      groupId,
    ])

    const requesterUser = await tx.oneOrNone(
      `select data from users where id = $1`,
      [auth.uid]
    )

    if (!group) throw new APIError(404, 'Group cannot be found')
    if (!affectedMember)
      throw new APIError(404, 'Member cannot be found in group')
    if (!requesterUser) throw new APIError(401, 'Your account was not found')

    const isAdminRequest = isAdmin(auth)
    const isModRequest = isMod(auth)

    if (!isAdminRequest && !isModRequest) {
      const requesterMembership = await tx.oneOrNone(
        'select role from group_members where member_id = $1 and group_id = $2',
        [auth.uid, groupId]
      )
      const requesterRole = requesterMembership?.role

      if (
        requesterRole !== 'admin' &&
        (!requesterRole || auth.uid !== affectedMember.member_id)
      ) {
        throw new APIError(403, 'User does not have permission to change roles')
      }

      if (auth.uid === affectedMember.member_id && role !== 'member')
        throw new APIError(403, 'You can only change your role to a lower role')
    }

    await tx.none(
      `update group_members set role = $1 where member_id = $2 and group_id = $3`,
      [role, memberId, groupId]
    )

    return { status: 'success', member: { ...affectedMember, role } }
  })
}
