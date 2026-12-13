import { convertContract, convertLiquidity } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { contractColumnsToSelect } from 'shared/utils'
import type { APIHandler } from './helpers/endpoint'

// A market's liquidity, chart annotations and edit history, the caller's
// poll vote and follow, and listings of markets by Topic.

export const getMarketLiquidity: APIHandler<'market/:id/liquidity'> = async ({
  id,
}) =>
  createSupabaseDirectClient().map(
    `select * from contract_liquidity where contract_id = $1
     order by created_time`,
    [id],
    convertLiquidity
  )

export const getChartAnnotations: APIHandler<
  'market/:id/chart-annotations'
> = async ({ id }) =>
  createSupabaseDirectClient().manyOrNone(
    `select * from chart_annotations where contract_id = $1
     order by event_time`,
    [id]
  )

export const getMarketEdits: APIHandler<'market/:id/edits'> = async ({
  id,
  countOnly,
}) => {
  const pg = createSupabaseDirectClient()
  if (countOnly) {
    const { count } = await pg.one<{ count: number }>(
      `select count(*) as count from contract_edits where contract_id = $1`,
      [id]
    )
    return { count }
  }
  const edits = await pg.map(
    `select e.*, u.username as current_creator_username
     from contract_edits e
     left join users u on u.id = e.data ->> 'creatorId'
     where e.contract_id = $1
     order by e.created_time desc, e.id desc`,
    [id],
    ({
      current_creator_username,
      ...edit
    }: Row<'contract_edits'> & { current_creator_username: string | null }) => {
      const username =
        current_creator_username || edit.data.creatorUsername || ''
      if (!username && !edit.data.creatorId && !edit.data.creatorName)
        return edit
      return {
        ...edit,
        data: {
          ...edit.data,
          creatorName: username || 'Unknown user',
          creatorUsername: username,
        },
      }
    }
  )
  return { count: edits.length, edits }
}

export const getMyPollVote: APIHandler<'get-my-poll-vote'> = async (
  { contractId },
  auth
) => ({
  optionIds: await createSupabaseDirectClient().map(
    `select id from votes where contract_id = $1 and user_id = $2
     order by rank is null, rank, created_time`,
    [contractId, auth.uid],
    (r) => r.id as string
  ),
})

export const getIsFollowingMarket: APIHandler<
  'get-is-following-market'
> = async ({ contractId }, auth) => {
  const row = await createSupabaseDirectClient().oneOrNone(
    `select 1 from contract_follows where contract_id = $1 and follow_id = $2`,
    [contractId, auth.uid]
  )
  return { following: !!row }
}

export const getPlatformCalibration: APIHandler<
  'get-platform-calibration'
> = async () => {
  const row = await createSupabaseDirectClient().oneOrNone<{
    data: Record<string, any>
  }>(
    `select data from platform_calibration
     order by created_time desc, id desc limit 1`
  )
  return { calibration: row?.data ?? null }
}

export const getMarketsInTopics: APIHandler<'markets-in-topics'> = async ({
  topicSlugs,
  ignoreSlugs,
  contractIds,
  limit,
}) =>
  createSupabaseDirectClient().map(
    `select ${contractColumnsToSelect} from contracts c
     where visibility = 'public'
       and exists (select 1 from json_each(c.data, '$.groupSlugs') g
         where g.value in ($1:list))
       and not exists (select 1 from json_each(c.data, '$.groupSlugs') g
         where g.value in ($2:list))
       ${contractIds ? 'and id in ($3:list)' : ''}
     order by last_updated_time desc
     limit $4`,
    [topicSlugs, ignoreSlugs ?? [], contractIds ?? [], limit],
    convertContract
  )
