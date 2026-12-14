import { createHash } from 'node:crypto'

import { convertContract } from 'common/db/convert'
import { APIHandler } from 'api/helpers/endpoint'
import { MAX_WATCHED_MARKETS } from 'common/watched-markets'
import { seesUnlistedOf } from 'shared/helpers/auth'
import { likeContains } from 'shared/helpers/search'
import { createSupabaseDirectClient } from 'shared/supabase/init'

export const getWatchedMarkets: APIHandler<'get-watched-markets'> = async (props, auth) => {
  const { userId, term, limit, offset, includeFollowFingerprint } = props
  const pg = createSupabaseDirectClient()
  const all = seesUnlistedOf(auth, userId)

  const cleanTerm = term?.trim()
  const pattern = cleanTerm ? likeContains(cleanTerm) : null
  const matchingFollows = `
    from contract_follows cf
    join contracts c on c.id = cf.contract_id
    where cf.follow_id = $1
      and ($2 is null or c.question like $2 escape '\\')
      and ($3 or c.visibility = 'public')`
  const newestFirst = 'order by cf.created_time desc, cf.contract_id desc'
  const matchArgs = [userId, pattern, all]
  const [{ total_count: totalCount }, followedIds] = await Promise.all([
    cleanTerm
      ? pg.one<{ total_count: number }>(
          `select count(*) as total_count
         from (
           select 1
           ${matchingFollows}
           limit $4
         ) t`,
          [...matchArgs, MAX_WATCHED_MARKETS]
        )
      : pg.one<{ total_count: number }>(
          `select count(*) as total_count
         from contract_follows cf
         join contracts c on c.id = cf.contract_id
         where cf.follow_id = $1
           and ($2 or c.visibility = 'public')`,
          [userId, all]
        ),
    includeFollowFingerprint
      ? pg.map(
          `select cf.contract_id ${matchingFollows} ${newestFirst} limit $4`,
          [...matchArgs, MAX_WATCHED_MARKETS],
          (row: { contract_id: string }) => row.contract_id
        )
      : undefined,
  ])
  const metadata = followedIds
    ? {
        totalCount,
        followFingerprint: createHash('sha256').update(JSON.stringify(followedIds)).digest('hex'),
      }
    : { totalCount }

  if (offset >= MAX_WATCHED_MARKETS || limit === 0) {
    return { contracts: [], ...metadata }
  }

  const effectiveLimit = Math.min(limit, MAX_WATCHED_MARKETS - offset)
  const contracts = await pg.map(
    `select c.data ${matchingFollows} ${newestFirst} limit $4 offset $5`,
    [...matchArgs, effectiveLimit, offset],
    convertContract
  )

  return { contracts, ...metadata }
}
