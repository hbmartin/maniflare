import { convertContract } from 'common/db/convert'
import { APIHandler } from 'api/helpers/endpoint'
import { MAX_WATCHED_MARKETS } from 'common/watched-markets'
import { likeContains } from 'shared/helpers/search'
import { createSupabaseDirectClient } from 'shared/supabase/init'

export const getWatchedMarkets: APIHandler<'get-watched-markets'> = async (
  props
) => {
  const { userId, term, limit, offset } = props
  const pg = createSupabaseDirectClient()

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
           limit $3
         ) t`,
        [userId, pattern, MAX_WATCHED_MARKETS]
      )
    : await pg.one<{ total_count: number }>(
        `select count(*) as total_count
         from contract_follows
         where follow_id = $1`,
        [userId]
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
     order by cf.created_time desc
     limit $3 offset $4`,
    [userId, pattern, effectiveLimit, offset],
    convertContract
  )

  return { contracts, totalCount }
}
