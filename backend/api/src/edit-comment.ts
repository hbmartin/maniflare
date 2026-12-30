import { validateComment } from 'api/create-comment'
import { APIError, type APIHandler } from 'api/helpers/endpoint'
import { onlyUsersWhoCanPerformAction } from 'api/helpers/rate-limit'
import { ContractComment } from 'common/comment'
import { Contract } from 'common/contract'
import { addedMentions, mentionedUsernames } from 'common/util/mentions'
import { getMentionRecipients, lookUpMentions } from 'shared/mentions'
import { createMentionInCommentNotification } from 'shared/notifications/create-new-contract-comment-notif'
import { getComment } from 'shared/supabase/contract-comments'
import { createSupabaseDirectClient, SupabaseDirectClient } from 'shared/supabase/init'
import { updateData } from 'shared/supabase/utils'
import { DbError } from 'shared/db/client'

export const editComment: APIHandler<'edit-comment'> = onlyUsersWhoCanPerformAction(
  'comment',
  async (props, auth) => {
    const { commentId, contractId, content } = props
    const { you: editor, contract, text } = await validateComment(contractId, auth.uid, content)

    const pg = createSupabaseDirectClient()
    const { comment, mentionedMembers, mentions } = await pg
      .tx(async (tx) => {
        const comment = await getComment(tx, commentId)
        if (comment.contractId !== contractId)
          throw new APIError(400, 'Comment does not belong to this market')

        if (editor.id !== comment.userId && editor.role !== 'admin')
          throw new APIError(403, 'You can only edit your own comments.')

        const mentionedMembers = await lookUpMentions(tx, mentionedUsernames(text))
        const mentions = mentionedMembers.map((member) => member.username)

        // The edit log keeps the version this edit replaces, so the edit
        // applies only if no other edit landed since it was read.
        tx.assert(
          `select 1 from contract_comments where comment_id = $1
             and data ->> '$.editedTime' is not $2`,
          [comment.id, comment.editedTime ?? null]
        )
        await editCommentContentInternal(tx, contract, comment, editor.id, text, mentions)
        return { comment, mentionedMembers, mentions }
      })
      .catch((e) => {
        if (e instanceof DbError && e.code === '23514')
          throw new APIError(
            409,
            'The comment changed while you were editing. Please refresh and try again.'
          )
        throw e
      })

    return {
      result: { success: true, mentions },
      continue: async () => {
        if (comment.deleted || comment.hidden) return
        await createMentionInCommentNotification(
          comment.id,
          editor,
          text,
          contract,
          getMentionRecipients(addedMentions(comment.content, text), mentionedMembers)
        )
      },
    }
  }
)

// Replaces a comment's content and logs the previous version.
const editCommentContentInternal = async (
  pg: SupabaseDirectClient,
  contract: Contract,
  comment: ContractComment,
  editorId: string,
  content: string,
  mentions: string[]
) => {
  await updateData(pg, 'contract_comments', 'comment_id', {
    comment_id: comment.id,
    content,
    mentions,
    editedTime: Date.now(),
  })
  await pg.none(
    `
      insert into contract_comment_edits (contract_id, editor_id, comment_id, data)
      values ($1, $2, $3, $4)
      `,
    [contract.id, editorId, comment.id, comment]
  )
}
