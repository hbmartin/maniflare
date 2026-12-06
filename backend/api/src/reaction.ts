import { createLikeNotification } from 'shared/notifications/create-new-like-notif'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { writeReaction } from 'shared/supabase/comment-reactions'
import { APIHandler } from './helpers/endpoint'

export const addOrRemoveReaction: APIHandler<'react'> = async (props, auth) => {
  const { contentId, contentType, remove, reactionType = 'like' } = props
  const pg = createSupabaseDirectClient()

  const inserted = await writeReaction(pg, {
    contentType,
    contentId,
    userId: auth.uid,
    type: reactionType,
    remove: !!remove,
  })
  if (inserted && reactionType === 'like') {
    return {
      result: { success: true },
      continue: () => createLikeNotification(inserted),
    }
  }
  return { success: true }
}
