import { followContractInternal } from 'api/follow-contract'
import { Bet } from 'common/bet'
import { ContractComment } from 'common/comment'
import { Contract, contractPath } from 'common/contract'
import { User } from 'common/user'
import { parseMentions, richTextToString } from 'common/util/parse'
import { compact } from 'lodash'
import { replied_users_info } from 'shared/create-notification'
import { createCommentOnContractNotification } from 'shared/notifications/create-new-contract-comment-notif'
import { getAnswer } from 'shared/supabase/answers'
import { updateContract } from 'shared/supabase/contracts'
import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
} from 'shared/supabase/init'
import { log, revalidateStaticProps } from 'shared/utils'

export const onCreateCommentOnContract = async (props: {
  contract: Contract
  comment: ContractComment
  creator: User
  bet?: Bet
}) => {
  const { contract, comment, creator, bet } = props
  const pg = createSupabaseDirectClient()
  const lastCommentTime = comment.createdTime
  await updateContract(pg, contract.id, {
    lastCommentTime,
    ...(creator.id !== contract.creatorId
      ? { lastUpdatedTime: Date.now() }
      : {}),
  })
  await revalidateStaticProps(contractPath(contract)).catch((e) =>
    log.error('Failed to revalidate contract after comment', {
      e,
      comment,
      creator,
    })
  )

  await followContractInternal(pg, contract.id, true, creator.id)

  await handleCommentNotifications(pg, comment, contract, creator, bet)
}

const getReplyInfo = async (
  pg: SupabaseDirectClient,
  comment: ContractComment,
  contract: Contract
) => {
  if (comment.answerOutcome && contract.outcomeType === 'MULTIPLE_CHOICE') {
    const answer = await getAnswer(pg, comment.answerOutcome)
    const comments = await pg.manyOrNone<{
      user_id: string
      data: ContractComment // Need data for context
    }>(
      `select user_id, data
      from contract_comments
      where contract_id = $1 and coalesce(data->>'answerOutcome', '') = $2
      order by created_time asc`,
      [contract.id, answer?.id ?? '']
    )
    return {
      repliedToAnswer: answer,
      repliedToType: 'answer',
      repliedUserId: answer?.userId,
      commentsInSameReplyChain: comments, // Comments replying to the same answer
    } as const
  } else if (comment.replyToCommentId) {
    const comments = await pg.manyOrNone<{
      user_id: string
      data: ContractComment
    }>(
      `select user_id, data
      from contract_comments where contract_id = $1
        and (coalesce(data->>'replyToCommentId', '') = $2
            or comment_id = $2)
      order by created_time asc`,
      [contract.id, comment.replyToCommentId]
    )
    return {
      repliedToAnswer: null,
      repliedToType: 'comment',
      repliedUserId: comments.find(
        (c) => c.data.id === comment.replyToCommentId
      )?.user_id,
      commentsInSameReplyChain: comments,
    } as const
  } else {
    return null
  }
}

export const handleCommentNotifications = async (
  pg: SupabaseDirectClient,
  comment: ContractComment,
  contract: Contract,
  commentCreator: User,
  bet: Bet | undefined
) => {
  const replyInfo = await getReplyInfo(pg, comment, contract)

  const mentionedUsers = compact(parseMentions(comment.content))

  const repliedUsers: replied_users_info = {}
  if (replyInfo) {
    const {
      repliedToType,
      repliedUserId,
      repliedToAnswer,
      commentsInSameReplyChain,
    } = replyInfo

    // The parent of the reply chain could be a comment or an answer
    if (repliedUserId && repliedToType)
      repliedUsers[repliedUserId] = {
        repliedToType,
        repliedToAnswerText: repliedToAnswer?.text,
        repliedToAnswerId: repliedToAnswer?.id,
        bet: bet,
      }

    if (commentsInSameReplyChain) {
      // Add users from the reply chain (parent and siblings) to notifications,
      // excluding the commenter and the direct recipient (already added)
      commentsInSameReplyChain.forEach((c) => {
        if (c.user_id !== comment.userId && c.user_id !== repliedUserId) {
          repliedUsers[c.user_id] = {
            repliedToType: 'comment',
            repliedToAnswerText: undefined,
            repliedToAnswerId: undefined,
            bet: undefined,
          }
        }
      })
    }
  }
  await createCommentOnContractNotification(
    comment.id,
    commentCreator,
    richTextToString(comment.content),
    contract,
    repliedUsers,
    mentionedUsers
  )
  return [...mentionedUsers, ...Object.keys(repliedUsers)]
}
