import { createSupabaseDirectClient } from 'shared/supabase/init'
import { type APIHandler } from './helpers/endpoint'
import { getLeaguesForUser } from 'shared/supabase/leagues'

export const getLeagues: APIHandler<'leagues'> = async (props) => {
  return getLeaguesForUser(createSupabaseDirectClient(), props)
}

export const getLeagueStandings: APIHandler<'league-standings'> = async ({
  season,
  userId,
}) =>
  createSupabaseDirectClient().manyOrNone(
    `select * from user_league_info
     where season = $1 ${userId ? 'and user_id = $2' : ''}
     order by mana_earned desc`,
    [season, userId]
  )
