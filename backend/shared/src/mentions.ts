import { TRADERS_MENTION } from 'common/util/mentions'
import { type SupabaseDirectClient } from 'shared/supabase/init'

export type MentionedMember = { id: string; username: string }

/** Who a notice of a mention goes to. */
export type MentionRecipients = {
  memberIds: string[]
  /** "@traders": everyone who bet or voted in the market. */
  traders: boolean
}

/** The active Members with these usernames, whatever their case, as they're spelled now. */
export const lookUpMentions = async (
  pg: SupabaseDirectClient,
  usernames: string[]
): Promise<MentionedMember[]> => {
  const names = usernames
    .map((username) => username.toLowerCase())
    .filter((name) => name !== TRADERS_MENTION)
  if (!names.length) return []
  return await pg.map(
    `select id, username from users
     where lower(username) in ($1:list) and deactivated_time is null`,
    [names],
    (r) => ({ id: r.id as string, username: r.username as string })
  )
}

/** Who to tell that a text mentions `usernames`: all of its names, or those an edit added. */
export const getMentionRecipients = (
  usernames: string[],
  members: MentionedMember[]
): MentionRecipients => {
  const names = new Set(usernames.map((username) => username.toLowerCase()))
  return {
    memberIds: members
      .filter((member) => names.has(member.username.toLowerCase()))
      .map((member) => member.id),
    traders: names.has(TRADERS_MENTION),
  }
}
