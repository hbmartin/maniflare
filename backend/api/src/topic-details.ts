import { convertGroup } from 'common/db/convert'
import { RATING_GROUP_SLUGS } from 'common/envs/constants'
import type { GroupMember } from 'common/group-member'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

// The caller's Topic memberships, Topics by slug, and the trending Topics.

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

export const getTrendingTopics: APIHandler<'trending-topics'> = async ({
  limit,
}) =>
  createSupabaseDirectClient().map(
    `select * from groups where slug not in ($1:list)
     order by importance_score desc limit $2`,
    [RATING_GROUP_SLUGS, limit],
    convertGroup
  )
