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
  const pageless = offset >= MAX_WATCHED_MARKETS || limit === 0
  const effectiveLimit = Math.min(limit, MAX_WATCHED_MARKETS - offset)
  // The count, the follows the fingerprint is made from and the page are
  // one batch, so they come from the same moment: a follow landing between
  // separate reads could leave a count that ends the list a market early,
  // with a fingerprint that already includes it.
  const [[{ total_count: totalCount }], followedIds, pageRows] = await pg.multi(
    [
      cleanTerm
        ? `select count(*) as total_count from (select 1 ${matchingFollows} limit $4) t`
        : `select count(*) as total_count ${matchingFollows}`,
      includeFollowFingerprint
        ? `select cf.contract_id ${matchingFollows} ${newestFirst} limit $4`
        : 'select 1 where 0',
      pageless
        ? 'select 1 where 0'
        : `select c.data ${matchingFollows} ${newestFirst} limit $5 offset $6`,
    ].join(';\n'),
    [userId, pattern, all, MAX_WATCHED_MARKETS, effectiveLimit, offset]
  )
  const contracts = pageRows.map(convertContract)
  const followFingerprint = includeFollowFingerprint
    ? createHash('sha256')
        .update(JSON.stringify(followedIds.map((row: { contract_id: string }) => row.contract_id)))
        .digest('hex')
    : undefined

  return followFingerprint === undefined
    ? { contracts, totalCount }
    : { contracts, totalCount, followFingerprint }
}
