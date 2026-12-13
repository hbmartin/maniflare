import { convertGroup } from 'common/db/convert'
import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
} from 'shared/supabase/init'
import { APIError } from 'common//api/utils'
import { getPrivateUser } from 'shared/utils'
import { TOPIC_IDS_YOU_CANT_FOLLOW } from 'common/group'
import { updatePrivateUser } from './users'
import { FieldVal } from './utils'
import type { GroupMember } from 'common/group-member'

export const getMemberGroupSlugs = async (
  userId: string,
  pg: SupabaseDirectClient
): Promise<string[]> => {
  return await pg.map(
    `select slug from groups where id in (
        select group_id from group_members where member_id = $1
    )`,
    [userId],
    (r) => r.slug as string
  )
}
export const getMemberTopics = async (
  userId: string,
  pg: SupabaseDirectClient
) => {
  return await pg.map(
    `select id,slug,name,importance_score,privacy_status,total_members from groups where id in (
        select group_id from group_members where member_id = $1
    ) order by importance_score desc`,
    [userId],
    convertGroup
  )
}
export const getGroupIdFromSlug = async (
  slug: string,
  pg: SupabaseDirectClient
): Promise<string | undefined> => {
  const group = await pg.oneOrNone<{ id: string }>(
    `select id from groups where slug = $1`,
    [slug]
  )
  return group?.id
}

export async function addUserToTopic(groupId: string, userId: string) {
  if (TOPIC_IDS_YOU_CANT_FOLLOW.includes(groupId)) {
    throw new APIError(403, 'You can not follow this topic.')
  }
  const pg = createSupabaseDirectClient()

  return pg.tx(async (tx) => {
    const newMemberExists = await tx.oneOrNone(
      'select 1 from group_members where member_id = $1 and group_id = $2',
      [userId, groupId]
    )
    if (newMemberExists)
      throw new APIError(403, 'User already exists in group!')

    const group = await tx.oneOrNone('select * from groups where id = $1', [
      groupId,
    ])

    if (!group) throw new APIError(404, 'Group cannot be found')

    const privateUser = await getPrivateUser(userId)
    if (privateUser && privateUser.blockedGroupSlugs.includes(group.slug)) {
      await updatePrivateUser(tx, userId, {
        blockedGroupSlugs: FieldVal.arrayRemove(group.slug),
      })
    }

    const member: GroupMember = {
      member_id: userId,
      group_id: groupId,
      role: 'member',
      created_time: Date.now(),
    }
    await tx.none(
      `insert into group_members (member_id, group_id, role, created_time)
       values ($<member_id>, $<group_id>, $<role>, $<created_time>)`,
      member
    )

    return { status: 'success' as const, member }
  })
}
