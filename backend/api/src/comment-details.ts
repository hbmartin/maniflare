import { APIError } from 'common/api/utils'
import { convertContractComment } from 'common/db/convert'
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
  createSupabaseDirectClient().manyOrNone(
    `select * from contract_comment_edits where comment_id = $1
     order by created_time desc, id desc`,
    [commentId]
  )
