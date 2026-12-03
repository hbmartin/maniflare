import { getContract } from 'shared/utils'
import { APIError, type APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getComment } from 'shared/supabase/contract-comments'
import { updateData } from 'shared/supabase/utils'
import { isAdmin, isMod } from 'shared/helpers/auth'

export const pinComment: APIHandler<'pin-comment'> = async (
  { commentPath },
  auth
) => {
  // Extract contractId from commentPath
  // Comment path is of the form /[username]/[contractId]/comment/[commentId] because firebase
  const [, contractId, , commentId] = commentPath.split('/')
  if (!contractId || !commentId) {
    throw new APIError(
      400,
      'Invalid comment path. If you can read this, tell sinclair to change this endpoint to have more sensible inputs'
    )
  }

  const pg = createSupabaseDirectClient()
  const contract = await getContract(pg, contractId)
  if (!contract) throw new APIError(404, 'Contract not found')

  const isContractCreator = contract.creatorId === auth.uid

  if (!isAdmin(auth) && !isContractCreator && !isMod(auth)) {
    throw new APIError(
      403,
      'Only the market creator or mod can pin/unpin comments'
    )
  }

  const comment = await getComment(pg, commentId)
  if (comment.contractId !== contractId)
    throw new APIError(400, 'Comment does not belong to this market')

  // update the comment
  await updateData(pg, 'contract_comments', 'comment_id', {
    comment_id: commentId,
    pinned: !comment.pinned,
    pinnedTime: Date.now(),
    pinnerId: auth.uid,
  })
}
