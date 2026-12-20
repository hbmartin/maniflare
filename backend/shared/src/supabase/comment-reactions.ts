import { APIError } from 'common/api/utils'
import { BET_REACTION_TYPES, Reaction, ReactionContentTypes, ReactionType } from 'common/reaction'
import { SupabaseDirectClient } from './init'

/**
 * Sets or clears a User's like or dislike on a comment or Market, or their
 * emoji on a bet, and keeps a comment's like and dislike counts. A User has
 * at most one of like and dislike on a piece of content, and one emoji on a
 * bet: setting one clears the other. The change and the recount
 * run as one atomic batch, so concurrent votes can't leave a duplicate or a
 * stale count. Returns the reaction it added, if any.
 */
export async function writeReaction(
  pg: SupabaseDirectClient,
  props: {
    contentType: ReactionContentTypes
    contentId: string
    userId: string
    type: ReactionType
    remove: boolean
  }
): Promise<Reaction | null> {
  const { contentType, contentId, userId, type, remove } = props
  const isBet = contentType === 'bet'
  if (isBet !== (BET_REACTION_TYPES as string[]).includes(type))
    throw new APIError(400, isBet ? 'React to a bet with an emoji' : 'Like or dislike it')
  const ownerId = await pg.oneOrNone(
    contentType === 'comment'
      ? 'select user_id as owner from contract_comments where comment_id = $1'
      : isBet
        ? 'select user_id as owner from contract_bets where bet_id = $1'
        : 'select creator_id as owner from contracts where id = $1',
    [contentId],
    (r: { owner: string } | null) => r?.owner ?? null
  )
  if (!ownerId && !remove)
    throw new APIError(
      404,
      `Failed to find ${isBet ? 'bet' : contentType === 'comment' ? 'comment' : 'market'}`
    )
  // Reactions on a bet are the club's, not the bettor's own.
  if (isBet && ownerId === userId && !remove)
    throw new APIError(403, 'You can’t react to your own bet')

  const exclusive = isBet ? BET_REACTION_TYPES : ['like', 'dislike']
  const values = { contentType, contentId, userId, type, ownerId, exclusive }
  const mine = `content_type = $<contentType> and content_id = $<contentId>
    and user_id = $<userId>`
  const statements = remove
    ? [`delete from user_reactions where ${mine} and reaction_type = $<type>`]
    : [
        `delete from user_reactions where ${mine}
           and reaction_type in ($<exclusive:list>) and reaction_type != $<type>`,
        `insert into user_reactions
           (content_id, content_type, content_owner_id, user_id, reaction_type)
         select $<contentId>, $<contentType>, $<ownerId>, $<userId>, $<type>
         where not exists (
           select 1 from user_reactions where ${mine} and reaction_type = $<type>
         )
         returning *`,
      ]
  if (contentType === 'comment' && ownerId)
    statements.push(
      `update contract_comments set (likes, dislikes) = (
         select count(distinct user_id) filter (where reaction_type = 'like'),
           count(distinct user_id) filter (where reaction_type = 'dislike')
         from user_reactions
         where content_type = 'comment' and content_id = $<contentId>
       )
       where comment_id = $<contentId>`
    )

  const results = await pg.multi<Reaction>(statements.join(';\n'), values)
  return remove ? null : (results[1][0] ?? null)
}
