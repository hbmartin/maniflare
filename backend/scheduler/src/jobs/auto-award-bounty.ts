import { sumBy } from 'lodash'

import { getAutoBountyPayoutPerHour } from 'common/bounty'
import type { BountiedQuestionContract } from 'common/contract'
import type { Insert, Row } from 'common/db/types'
import { HOUR_MS } from 'common/util/time'
import { awardBounty } from 'shared/bounty'
import type { JobContext } from 'shared/jobs/run-job'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { bulkInsert } from 'shared/supabase/utils'
import { log } from 'shared/utils'

export const autoAwardBounty = async ({ runId, startedAt }: JobContext) => {
  const pg = createSupabaseDirectClient()
  const planned = await pg.oneOrNone(
    'select id from bounty_runs where id = $1',
    [runId]
  )
  if (!planned) {
    const contracts = await pg.map(
      `select data from contracts
       where outcome_type = 'BOUNTIED_QUESTION'
       and data ->> '$.bountyLeft' > 1
       and data ->> '$.isAutoBounty' = 1
       and created_time < $1 - ${HOUR_MS}`,
      [startedAt],
      (r) => r.data as BountiedQuestionContract
    )
    const awards: Insert<'scheduled_bounty_awards'>[] = []
    for (const contract of contracts) {
      const comments = await pg.manyOrNone<{
        likes: number
        comment_id: string
        user_id: string
      }>(
        `select comment_id, user_id, likes from contract_comments
         where contract_id = $1 and likes > 0`,
        [contract.id]
      )
      const totalLikes = sumBy(comments, 'likes')
      const totalPayout = getAutoBountyPayoutPerHour(contract, startedAt)
      for (const comment of comments) {
        awards.push({
          run_id: runId,
          contract_id: contract.id,
          from_user_id: contract.creatorId,
          to_user_id: comment.user_id,
          comment_id: comment.comment_id,
          amount: (comment.likes / totalLikes) * totalPayout,
        })
      }
    }
    await pg.tx(async (tx) => {
      await tx.none(
        'insert into bounty_runs (id, started_at) values ($1, $2)',
        [runId, startedAt]
      )
      await bulkInsert(tx, 'scheduled_bounty_awards', awards)
    })
  }

  const unpaid = await pg.manyOrNone<Row<'scheduled_bounty_awards'>>(
    `select * from scheduled_bounty_awards
     where run_id = $1 and txn_id is null
     order by contract_id, comment_id`,
    [runId]
  )
  let failed = 0
  for (const award of unpaid) {
    try {
      await awardBounty({
        runId,
        contractId: award.contract_id,
        fromUserId: award.from_user_id,
        toUserId: award.to_user_id,
        commentId: award.comment_id,
        amount: award.amount,
      })
    } catch (err) {
      failed++
      log.error('Could not award a bounty', {
        runId,
        commentId: award.comment_id,
        err,
      })
    }
  }
  if (failed) throw new Error(`${failed} bounty awards failed`)
}
