import { getAutoBountyPayoutPerHour } from 'common/bounty'
import { BountiedQuestionContract } from 'common/contract'
import { sumBy } from 'lodash'
import { awardBounty } from 'shared/bounty'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { log, revalidateContractStaticProps } from 'shared/utils'

export const autoAwardBounty = async () => {
  const pg = createSupabaseDirectClient()

  const contracts = await pg.map(
    `select data from contracts
    where
      outcome_type = 'BOUNTIED_QUESTION'
      and (data->>'bountyLeft')::numeric > 1
      and data->>'isAutoBounty' = 'true'
      and created_time < now() - interval '1 hour'
  `,
    [],
    (r) => r.data as BountiedQuestionContract
  )

  log(
    'Auto awarding bounties for contracts:',
    contracts.map((c) => c.question)
  )

  for (const contract of contracts) {
    const totalPayout = getAutoBountyPayoutPerHour(contract)
    log('total payout', totalPayout)
    const comments = await pg.map(
      `select
        comment_id, user_id, likes, (data->>'bountyAwarded')::numeric as bounty_awarded
      from contract_comments
      where contract_id = $1
      and likes > 0`,
      [contract.id],
      (r) => ({
        likes: Number(r.likes),
        commentId: r.comment_id as string,
        userId: r.user_id as string,
        bountyAwarded: Number(r.bounty_awarded ?? 0),
      })
    )
    log('comments', comments)
    const totalLikes = sumBy(comments, 'likes')

    for (const comment of comments) {
      const { likes, commentId, userId, bountyAwarded } = comment
      const amount = (likes / totalLikes) * totalPayout
      await awardBounty({
        contractId: contract.id,
        fromUserId: contract.creatorId,
        toUserId: userId,
        commentId,
        prevBountyAwarded: bountyAwarded,
        amount,
      })
    }

    await revalidateContractStaticProps(contract)
  }

  log('Done awarding bounties')
}
