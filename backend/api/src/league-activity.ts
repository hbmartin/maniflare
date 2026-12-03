import { Bet } from 'common/bet'
import { ContractComment } from 'common/comment'
import { Contract } from 'common/contract'
import { uniq } from 'lodash'
import {
  SupabaseDirectClient,
  createSupabaseDirectClient,
} from 'shared/supabase/init'
import { getSeasonStartAndEnd } from 'shared/supabase/leagues'
import { log } from 'shared/utils'
import { APIHandler } from './helpers/endpoint'

export const leagueActivity: APIHandler<'league-activity'> = async (props) => {
  const { season, cohort } = props

  const pg = createSupabaseDirectClient()
  return await getLeagueActivity(pg, season, cohort)
}

export const getLeagueActivity = async (
  pg: SupabaseDirectClient,
  season: number,
  cohort: string
) => {
  const userIds = await pg.map(
    `select user_id from leagues
    where season = $1 and cohort = $2
  `,
    [season, cohort],
    (row: { user_id: string }) => row.user_id
  )

  const boundaries = await getSeasonStartAndEnd(pg, season)
  if (!boundaries) {
    log.error(`Season ${season} not found in leagues_season_end_times`)
    return { contracts: [], bets: [], comments: [] }
  }
  const { seasonStart: start, seasonEnd: end } = boundaries

  const bets = await pg.map<Bet>(
    `select
      cb.data
    from contract_bets cb
    where
      cb.user_id in ($1:list)
      and cb.created_time >= $2
      and cb.created_time < $3
      and coalesce(cb.is_redemption, 0) = 0
    order by cb.created_time desc
    limit 10000
  `,
    [userIds, start, end],
    (row) => row.data
  )
  log('bets ' + bets.length)

  const comments = await pg.map<ContractComment>(
    `select
      cc.data
    from contract_comments cc
    where
      cc.user_id in ($1:list)
      and cc.created_time >= $2
      and cc.created_time < $3
    order by cc.created_time desc
    limit 1000
  `,
    [userIds, start, end],
    (row) => row.data
  )
  log('comments ' + comments.length)

  const contractIds = uniq([
    ...bets.map((b) => b.contractId),
    ...comments.map((c) => c.contractId),
  ])

  const contracts = await pg.map<Contract>(
    `select
      data from contracts
    where
      id in ($1:list)
      and visibility = 'public'
      `,
    [contractIds],
    (row) => row.data
  )

  const contractSet = new Set(contracts.map((contract) => contract.id))
  const publicBets = bets.filter((bet) => contractSet.has(bet.contractId))
  const publicComments = comments.filter((comment) =>
    contractSet.has(comment.contractId)
  )
  return {
    contracts,
    bets: publicBets,
    comments: publicComments,
  }
}
