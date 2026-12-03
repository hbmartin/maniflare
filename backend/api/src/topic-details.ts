import { convertGroup } from 'common/db/convert'
import type { GroupMember } from 'common/group-member'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

// The caller's Topic memberships, and Topics by slug.

export const getMyGroupRoles: APIHandler<'get-my-group-roles'> = async (
  { groupId },
  auth
) =>
  createSupabaseDirectClient().map(
    `select group_id, role from group_members
     where member_id = $1 ${groupId ? 'and group_id = $2' : ''}`,
    [auth.uid, groupId],
    (r) => ({
      groupId: r.group_id as string,
      role: r.role as GroupMember['role'],
    })
  )

export const getGroupsBySlugs: APIHandler<'groups-by-slugs'> = async ({
  slugs,
}) =>
  createSupabaseDirectClient().map(
    `select * from groups where slug in ($1:list)`,
    [slugs],
    convertGroup
  )
