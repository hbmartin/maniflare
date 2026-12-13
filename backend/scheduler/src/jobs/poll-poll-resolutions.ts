import { PollContract, PollType } from 'common/contract'
import { PollOption } from 'common/poll-option'
import { buildPollClosedNotifications } from 'shared/create-notification'
import { DbError } from 'shared/db/client'
import { NOW_MS } from 'shared/db/sql'
import { bulkInsertNotifications } from 'shared/supabase/notifications'
import { log } from 'shared/utils'
import { broadcastUpdatedContract } from 'shared/websockets/helpers'
import {
  createSupabaseDirectClient,
  SupabaseDirectClient,
} from 'shared/supabase/init'

type ClosedPollSnapshot = {
  data: PollContract
  close_time: number
  unique_bettor_count: number
}

export async function pollPollResolutions() {
  const pg = createSupabaseDirectClient()
  const closedPolls = await pg.manyOrNone<ClosedPollSnapshot>(
    `select data, close_time, unique_bettor_count from contracts
     where outcome_type = 'POLL' and close_time <= ${NOW_MS}
       and resolution_time is null and coalesce(data ->> '$.isResolved', 0) = 0`
  )

  // Each poll commits on its own, so one that fails doesn't stop the rest.
  // It stays unresolved and the next run tries it again.
  const results = await Promise.allSettled(
    closedPolls.map((poll) => resolveClosedPoll(pg, poll))
  )
  const failures = results.flatMap((result, i) =>
    result.status === 'rejected'
      ? [{ id: closedPolls[i].data.id, err: result.reason as unknown }]
      : []
  )
  for (const { id, err } of failures)
    log.error(`Couldn't resolve poll ${id}`, { err })
  if (failures.length)
    throw new AggregateError(
      failures.map(({ err }) => err),
      `${failures.length} of ${closedPolls.length} closed polls couldn't be resolved`
    )
}

export async function resolveClosedPoll(
  pg: SupabaseDirectClient,
  { data: poll, close_time, unique_bettor_count }: ClosedPollSnapshot
) {
  const { id, options, visibility, pollType = 'single' } = poll
  const winnerIds =
    pollType === 'ranked-choice'
      ? await getMinimaxWinners(pg, id, options)
      : getMaxVoteIds(options)
  const update = {
    resolutionTime: Date.now(),
    resolutions: winnerIds,
    isResolved: true,
  }
  const notifications = await buildPollClosedNotifications(
    pg,
    getWinnerNotificationMessage(options, winnerIds, pollType),
    poll
  )

  // The poll is resolved and its followers notified in one batch, or
  // neither, so a run that fails leaves both to the next. A vote and its
  // count commit together: if the tally or the deadline changed while we
  // counted, nothing is written and the next run reads the new snapshot.
  try {
    await pg.tx(async (tx) => {
      tx.assert(
        `select 1 where not exists (
           select 1 from contracts where id = $1 and outcome_type = 'POLL'
             and close_time = $2 and close_time <= ${NOW_MS}
             and unique_bettor_count = $3 and resolution_time is null
             and coalesce(data ->> '$.isResolved', 0) = 0
         )`,
        [id, close_time, unique_bettor_count]
      )
      await tx.none(
        `update contracts set data = json_patch(data, $2) where id = $1`,
        [id, update]
      )
      tx.afterCommit(() =>
        broadcastUpdatedContract(visibility, { id, ...update })
      )
      await bulkInsertNotifications(notifications, tx)
    })
  } catch (err) {
    if (!(err instanceof DbError && err.code === '23514')) throw err
    log('Discarded a stale poll tally or deadline', { contractId: id })
  }
}

// Minimax method for ranked-choice voting
// Winner = candidate whose worst pairwise defeat is smallest
async function getMinimaxWinners(
  pg: SupabaseDirectClient,
  contractId: string,
  options: PollOption[]
): Promise<string[]> {
  // Fetch all votes with rankings
  const votes = await pg.manyOrNone<{
    user_id: string
    id: string // option id
    rank: number
  }>(
    `select user_id, id, rank from votes 
     where contract_id = $1 and rank is not null`,
    [contractId]
  )

  if (votes.length === 0) {
    // No ranked votes, fall back to vote count
    return getMaxVoteIds(options)
  }

  // Group votes by user
  const votesByUser = new Map<string, Map<string, number>>()
  for (const vote of votes) {
    if (!votesByUser.has(vote.user_id)) {
      votesByUser.set(vote.user_id, new Map())
    }
    votesByUser.get(vote.user_id)!.set(vote.id, vote.rank)
  }

  const optionIds = options.map((o) => o.id)

  // Build pairwise preference matrix
  // pairwise[A][B] = number of voters who prefer A over B
  const pairwise = new Map<string, Map<string, number>>()
  for (const a of optionIds) {
    pairwise.set(a, new Map())
    for (const b of optionIds) {
      pairwise.get(a)!.set(b, 0)
    }
  }

  // Count pairwise preferences
  for (const [, userRankings] of votesByUser) {
    for (const a of optionIds) {
      for (const b of optionIds) {
        if (a === b) continue

        const rankA = userRankings.get(a)
        const rankB = userRankings.get(b)

        // Lower rank = better (1st > 2nd > 3rd)
        // If A is ranked and B is not, A wins
        // If both ranked, lower rank wins
        // If neither ranked, no preference
        if (rankA !== undefined && rankB === undefined) {
          pairwise.get(a)!.set(b, pairwise.get(a)!.get(b)! + 1)
        } else if (
          rankA !== undefined &&
          rankB !== undefined &&
          rankA < rankB
        ) {
          pairwise.get(a)!.set(b, pairwise.get(a)!.get(b)! + 1)
        }
      }
    }
  }

  // Calculate worst defeat for each option
  // Defeat margin = pairwise[B][A] - pairwise[A][B] (how badly A loses to B)
  const worstDefeat = new Map<string, number>()
  for (const a of optionIds) {
    let worst = -Infinity // Start with "no defeats"
    for (const b of optionIds) {
      if (a === b) continue
      const aBeatsB = pairwise.get(a)!.get(b)!
      const bBeatsA = pairwise.get(b)!.get(a)!
      const defeatMargin = bBeatsA - aBeatsB // Positive = A loses to B
      if (defeatMargin > worst) {
        worst = defeatMargin
      }
    }
    worstDefeat.set(a, worst)
  }

  // Winner = option(s) with smallest worst defeat
  let minDefeat = Infinity
  for (const [, defeat] of worstDefeat) {
    if (defeat < minDefeat) {
      minDefeat = defeat
    }
  }

  const winners: string[] = []
  for (const [optionId, defeat] of worstDefeat) {
    if (defeat === minDefeat) {
      winners.push(optionId)
    }
  }

  return winners
}

// Get options with highest vote count (for single and multi-select)
export function getMaxVoteIds(arr: PollOption[]): string[] {
  const result = arr.reduce<{ maxVotes: number; maxVoteIds: string[] }>(
    (acc, item) => {
      if (item.votes > acc.maxVotes) {
        return { maxVotes: item.votes, maxVoteIds: [item.id] }
      } else if (item.votes === acc.maxVotes) {
        acc.maxVoteIds.push(item.id)
      }
      return acc
    },
    { maxVotes: -Infinity, maxVoteIds: [] }
  )

  return result.maxVoteIds
}

function getWinnerNotificationMessage(
  options: PollOption[],
  winnerIds: string[],
  pollType: PollType
): string {
  if (winnerIds.length !== 1) {
    return `It's a tie!`
  }

  const winner = options.find((o) => o.id === winnerIds[0])
  if (!winner) {
    return `It's a tie!`
  }

  // Bound the text copied into each notification in the resolution batch.
  const maxOptionLength = 500
  const characters = Array.from(winner.text)
  const winnerText =
    characters.length > maxOptionLength
      ? `${characters.slice(0, maxOptionLength).join('')}…`
      : winner.text
  if (pollType === 'ranked-choice') {
    return `'${winnerText}' won by ranked-choice voting`
  }

  return `'${winnerText}' won with ${winner.votes} votes`
}
