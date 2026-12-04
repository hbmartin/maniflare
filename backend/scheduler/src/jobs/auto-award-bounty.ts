import { getAutoBountyPayoutPerHour } from 'common/bounty'
import { BountiedQuestionContract } from 'common/contract'
import { sumBy } from 'lodash'
import { awardBounty } from 'shared/bounty'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { NOW_MS } from 'shared/db/sql'
import { log } from 'shared/utils'
import { HOUR_MS } from 'common/util/time'

export const autoAwardBounty = async () => {
  const pg = createSupabaseDirectClient()

  const contracts = await pg.map(
    `select data from contracts
    where
      outcome_type = 'BOUNTIED_QUESTION'
      and data ->> '$.bountyLeft' > 1
      and data ->> '$.isAutoBounty' = 1
      and created_time < ${NOW_MS} - ${HOUR_MS}
  `,
    [],
    (r) => r.data as BountiedQuestionContract
  )

  log(
    'Auto awarding bounties for contracts:',
    contracts.map((c) => c.question)
  )

  let failed = 0
  for (const contract of contracts) {
    const totalPayout = getAutoBountyPayoutPerHour(contract)
    log('total payout', totalPayout)
    const comments = await pg.map(
      `select
        comment_id, user_id, likes
      from contract_comments
      where contract_id = $1
      and likes > 0`,
      [contract.id],
      (r) => ({
        likes: Number(r.likes),
        commentId: r.comment_id as string,
        userId: r.user_id as string,
      })
    )
    log('comments', comments)
    const totalLikes = sumBy(comments, 'likes')

    for (const comment of comments) {
      const { likes, commentId, userId } = comment
      const amount = (likes / totalLikes) * totalPayout
      // One award that can't be paid (its author banned, the bounty spent
      // by a concurrent award) doesn't hold up the rest.
      try {
        await awardBounty({
          contractId: contract.id,
          fromUserId: contract.creatorId,
          toUserId: userId,
          commentId,
          amount,
        })
      } catch (err) {
        failed++
        log.error('Could not award a bounty', {
          contractId: contract.id,
          commentId,
          err,
        })
      }
    }
  }

  // The run is recorded as failed, for the Jobs page, once all have had
  // their turn.
  if (failed) throw new Error(`${failed} bounty awards failed`)
  log('Done awarding bounties')
}
