import { createSupabaseDirectClient } from 'shared/supabase/init'
import { addUserToTopic } from 'shared/supabase/groups'
import { APIHandler } from './helpers/endpoint'

export const followtopic: APIHandler<'follow-topic'> = async (props, auth) => {
  const { groupId, follow } = props
  if (follow) return addUserToTopic(groupId, auth.uid)

  await createSupabaseDirectClient().none(
    `delete from group_members where group_id = $1 and member_id = $2`,
    [groupId, auth.uid]
  )
  return { status: 'success' as const }
}
