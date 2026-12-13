import { APIError } from 'common/api/utils'
import { convertContractComment } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

// One comment, a market's pinned comments and comment count, and a
// comment's edit history.

export const getCommentById: APIHandler<'get-comment'> = async ({
  commentId,
}) => {
  const comment = await createSupabaseDirectClient().oneOrNone(
    `select * from contract_comments where comment_id = $1`,
    [commentId],
    (r) => (r ? convertContractComment(r) : null)
  )
  if (!comment) throw new APIError(404, 'Comment not found')
  return comment
}

export const getPinnedComments: APIHandler<'pinned-comments'> = async ({
  contractId,
}) =>
  createSupabaseDirectClient().map(
    `select * from contract_comments
     where contract_id = $1
       and data ->> 'pinned' = 1
       and coalesce(data ->> 'deleted', 0) = 0
     order by created_time desc`,
    [contractId],
    convertContractComment
  )

export const getCommentCount: APIHandler<'comment-count'> = async ({
  contractId,
}) =>
  createSupabaseDirectClient().one<{ count: number }>(
    `select count(*) as count from contract_comments where contract_id = $1`,
    [contractId]
  )

export const getCommentEdits: APIHandler<'comment-edits'> = async ({
  commentId,
}) =>
  createSupabaseDirectClient().map(
    `select e.*, u.username as current_author_username
     from contract_comment_edits e
     left join users u on u.id = e.data ->> 'userId'
     where e.comment_id = $1
     order by e.created_time desc, e.id desc`,
    [commentId],
    ({
      current_author_username,
      ...edit
    }: Row<'contract_comment_edits'> & {
      current_author_username: string | null
    }) => {
      const username = current_author_username || edit.data.userUsername || ''
      if (!username && !edit.data.userId && !edit.data.userName) return edit
      return {
        ...edit,
        data: {
          ...edit.data,
          userName: username || 'Unknown user',
          userUsername: username,
        },
      }
    }
  )
