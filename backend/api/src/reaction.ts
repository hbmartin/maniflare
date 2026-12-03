import { createLikeNotification } from 'shared/notifications/create-new-like-notif'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { writeCommentReaction } from 'shared/supabase/comment-reactions'
import { APIError, APIHandler } from './helpers/endpoint'

export const addOrRemoveReaction: APIHandler<'react'> = async (props, auth) => {
  const { contentId, contentType, remove, reactionType = 'like' } = props
  const userId = auth.uid

  const pg = createSupabaseDirectClient()

  if (contentType === 'comment') {
    const inserted = await pg.tx((tx) =>
      writeCommentReaction(tx, contentId, userId, reactionType, !!remove)
    )
    if (inserted && reactionType === 'like')
      await createLikeNotification(inserted)
    return { success: true }
  }
  const deleteReaction = async (deleteReactionType: string) => {
    await pg.none(
      `delete from user_reactions
       where user_id = $1 and content_id = $2 and content_type = $3 and reaction_type = $4`,
      [userId, contentId, contentType, deleteReactionType]
    )
  }

  if (remove) {
    await deleteReaction(reactionType)
    return { success: true }
  }

  const ownerId = await pg.oneOrNone(
    `select creator_id from contracts where id = $1`,
    [contentId],
    (r) => r?.creator_id as string | undefined
  )
  if (!ownerId) {
    throw new APIError(404, 'Failed to find contract')
  }

  // see if reaction exists already
  const existingReactions = await pg.manyOrNone(
    `select * from user_reactions
     where content_id = $1 and content_type = $2 and user_id = $3`,
    [contentId, contentType, userId]
  )

  if (existingReactions.length > 0) {
    const existingReactionType = existingReactions[0].reaction_type
    if (existingReactionType === reactionType) {
      return { success: true }
    }
    await deleteReaction(existingReactionType)
  }

  const reactionRow = await pg.one(
    `insert into user_reactions
     (content_id, content_type, content_owner_id, user_id, reaction_type)
     values ($1, $2, $3, $4, $5)
     returning *`,
    [contentId, contentType, ownerId, userId, reactionType]
  )

  if (reactionType === 'like') {
    await createLikeNotification(reactionRow)
  }

  return { success: true }
}
