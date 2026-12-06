import { convertContract } from 'common/db/convert'
import { APIHandler } from 'api/helpers/endpoint'
import { MAX_WATCHED_MARKETS } from 'common/watched-markets'
import { seesUnlistedOf } from 'shared/helpers/auth'
import { likeContains } from 'shared/helpers/search'
import { createSupabaseDirectClient } from 'shared/supabase/init'

export const getWatchedMarkets: APIHandler<'get-watched-markets'> = async (
  props,
  auth
) => {
  const { userId, term, limit, offset } = props
  const pg = createSupabaseDirectClient()
  const all = seesUnlistedOf(auth, userId)

  const cleanTerm = term?.trim()
  const pattern = cleanTerm ? likeContains(cleanTerm) : null
  const { total_count: totalCount } = cleanTerm
    ? await pg.one<{ total_count: number }>(
        `select count(*) as total_count
         from (
           select 1
           from contract_follows cf
           join contracts c on c.id = cf.contract_id
           where cf.follow_id = $1
             and c.question like $2 escape '\\'
             and ($4 or c.visibility = 'public')
           limit $3
         ) t`,
        [userId, pattern, MAX_WATCHED_MARKETS, all]
      )
    : await pg.one<{ total_count: number }>(
        `select count(*) as total_count
         from contract_follows cf
         join contracts c on c.id = cf.contract_id
         where cf.follow_id = $1
           and ($2 or c.visibility = 'public')`,
        [userId, all]
      )

  if (offset >= MAX_WATCHED_MARKETS || limit === 0) {
    return { contracts: [], totalCount }
  }

  const effectiveLimit = Math.min(limit, MAX_WATCHED_MARKETS - offset)
  const contracts = await pg.map(
    `select c.data
     from contract_follows cf
     join contracts c on c.id = cf.contract_id
     where cf.follow_id = $1
       and ($2 is null or c.question like $2 escape '\\')
       and ($5 or c.visibility = 'public')
     order by cf.created_time desc
     limit $3 offset $4`,
    [userId, pattern, effectiveLimit, offset, all],
    convertContract
  )

  return { contracts, totalCount }
}
