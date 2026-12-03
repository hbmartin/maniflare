import { getContract, getUser } from 'shared/utils'
import { getComment } from 'shared/supabase/contract-comments'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updateData } from 'shared/supabase/utils'
import { APIError, type APIHandler } from './helpers/endpoint'
import { trackPublicEvent } from 'shared/analytics'
import { onlyUsersWhoCanPerformAction } from './helpers/rate-limit'
import { isAdmin, isMod, getUserRole } from 'shared/helpers/auth'

export const hideComment: APIHandler<'hide-comment'> =
  onlyUsersWhoCanPerformAction(
    'hideComment',
    async ({ commentPath, action = 'hide' }, auth) => {
      // Comment path is of the form /[username]/[contractId]/comment/[commentId] because firebase
      const [, contractId, , commentId] = commentPath.split('/')
      if (!contractId || !commentId) {
        throw new APIError(
          400,
          'Invalid comment path. If you can read this, tell sinclair to change this endpoint to have more sensible inputs'
        )
      }

      const pg = createSupabaseDirectClient()
      const user = await getUser(auth.uid)
      if (!user) throw new APIError(404, 'User not found')
      if (user.userDeleted)
        throw new APIError(403, 'Your account has been deleted')

      const contract = await getContract(pg, contractId)
      if (!contract) throw new APIError(404, 'Contract not found')

      const isContractCreator = contract.creatorId === auth.uid
      const isAdminUser = isAdmin(auth)
      const isModUser = isMod(auth)

      // For delete action, only admins and mods can delete (not contract creators)
      if (action === 'delete') {
        if (!isAdminUser && !isModUser) {
          throw new APIError(403, 'Only admins and mods can delete comments')
        }
      } else {
        // For hide action, contract creators, admins, and mods can hide
        if (!isAdminUser && !isContractCreator && !isModUser) {
          throw new APIError(
            403,
            'Only the market creator, admin, or mod can hide/unhide comments'
          )
        }
      }

      const comment = await pg.tx(async (tx) => {
        const comment = await getComment(tx, commentId)
        if (comment.contractId !== contractId)
          throw new APIError(400, 'Comment does not belong to this market')

        if (
          (await getUserRole(tx, comment.userId)) != null &&
          (action === 'delete' || !comment.hidden)
        ) {
          throw new APIError(
            403,
            'You cannot hide or delete comments from admins or mods'
          )
        }

        if (action === 'delete') {
          if (comment.deleted) return comment
          await updateData(tx, 'contract_comments', 'comment_id', {
            comment_id: commentId,
            deleted: true,
            deletedTime: Date.now(),
            deleterId: auth.uid,
          })
        } else {
          const hide = !comment.hidden
          await updateData(tx, 'contract_comments', 'comment_id', {
            comment_id: commentId,
            hidden: hide,
            hiddenTime: hide ? Date.now() : undefined,
            hiderId: auth.uid,
          })
        }
        return comment
      })

      return {
        result: { success: true },
        continue: async () => {
          await trackPublicEvent(
            auth.uid,
            action === 'delete' ? 'delete_comment' : 'hide_comment',
            {
              contractId,
              commentId,
              [action === 'delete' ? 'deleted' : 'hidden']:
                action === 'delete' ? !comment.deleted : !comment.hidden,
              userId: auth.uid,
            }
          )
        },
      }
    }
  )
