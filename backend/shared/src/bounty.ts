import { convertTxn } from 'common/db/convert'
import { runAwardBountyTxn } from './txn/run-bounty-txn'
import { createSupabaseDirectClient } from './supabase/init'
import { updateData } from './supabase/utils'
import { getContractSupabase, getUser } from 'shared/utils'
import { APIError } from 'common/api/utils'
import { canSendMana } from 'common/can-send-mana'
import { UserBan } from 'common/user'
import { NOW_MS } from 'shared/db/sql'
import { command } from 'shared/coordinator/commands'
import { getComment } from 'shared/supabase/contract-comments'

// Awards part of a bountied question's bounty to a comment. A command: it
// runs in the write coordinator, from the API or the scheduler.
export const awardBounty = (props: {
  contractId: string
  fromUserId: string
  toUserId: string
  commentId: string
  amount: number
  runId?: string
}) => awardBountyCommand(props, { uid: props.fromUserId })

export const awardBountyCommand = command(
  'award-bounty',
  async (props: {
    contractId: string
    fromUserId: string
    toUserId: string
    commentId: string
    amount: number
    runId?: string
  }) => {
    const { contractId, fromUserId, toUserId, commentId, amount, runId } = props

    const pg = createSupabaseDirectClient()

    const user = await getUser(fromUserId)
    if (!user) throw new APIError(404, 'User not found')

    // Fetch bans for the user
    const userBans = await pg.manyOrNone<UserBan>(
      `SELECT * FROM user_bans WHERE user_id = $1 AND ended_at IS NULL AND (end_time IS NULL OR end_time > ${NOW_MS})`,
      [fromUserId]
    )

    const { canSend, message } = canSendMana(user, userBans)
    if (!canSend) {
      throw new APIError(403, message)
    }

    const contract = await getContractSupabase(contractId)

    if (!contract) throw new APIError(404, 'Contract not found')
    if (
      contract.mechanism !== 'none' ||
      contract.outcomeType !== 'BOUNTIED_QUESTION'
    ) {
      throw new APIError(
        400,
        'Invalid contract, only bountied questions are supported'
      )
    }

    if (contract.creatorId !== fromUserId) {
      throw new APIError(
        403,
        'A bounty can only be given by the creator of the question'
      )
    }

    return await pg.tx(async (tx) => {
      if (runId) {
        const planned = await tx.one<{ txn_id: string | null }>(
          `select txn_id from scheduled_bounty_awards
           where run_id = $1 and contract_id = $2 and comment_id = $3`,
          [runId, contractId, commentId]
        )
        if (planned.txn_id) {
          return convertTxn(
            await tx.one('select * from txns where id = $1', [planned.txn_id])
          )
        }
      }
      const comment = await getComment(tx, commentId)
      if (comment.contractId !== contractId)
        throw new APIError(404, 'Comment not found on this question')
      const txn = await runAwardBountyTxn(tx, {
        fromId: contractId,
        fromType: 'CONTRACT',
        toId: toUserId,
        toType: 'USER',
        amount,
        token: 'M$',
        category: 'BOUNTY_AWARDED',
        data: { comment: commentId },
      })
      await updateData(tx, 'contract_comments', 'comment_id', {
        comment_id: commentId,
        bountyAwarded: (comment.bountyAwarded ?? 0) + amount,
      })
      if (runId)
        await tx.none(
          `update scheduled_bounty_awards set txn_id = $4
           where run_id = $1 and contract_id = $2 and comment_id = $3`,
          [runId, contractId, commentId, txn.id]
        )
      return txn
    })
  }
)
