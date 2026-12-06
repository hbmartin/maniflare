import { convertContract } from 'common/db/convert'
import { uniqBy } from 'lodash'

import { APIHandler } from 'api/helpers/endpoint'
import { Contract } from 'common/contract'
import { PrivateUser } from 'common/user'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { privateUserBlocksSql } from 'shared/supabase/search-contracts'
import {
  from,
  limit as lim,
  orderBy as order,
  renderSql,
  select,
  where,
} from 'shared/supabase/sql-builder'
import { contractColumnsToSelect } from 'shared/utils'

export const getFeed: APIHandler<'get-feed'> = async (props) => {
  const { userId, limit, offset, ignoreContractIds } = props
  const pg = createSupabaseDirectClient()
  const privateUser = await pg.oneOrNone(
    `select data from private_users where id = $1`,
    [userId],
    (r) => r?.data as PrivateUser | undefined
  )
  return await fetchFeed(
    pg,
    limit,
    offset,
    ignoreContractIds,
    userId,
    privateUser ?? undefined
  )
}

// Open, listed markets ordered by importance. For a signed-in user, markets
// by creators they follow come first, and their blocks are respected.
export async function fetchFeed(
  pg: ReturnType<typeof createSupabaseDirectClient>,
  limit: number,
  offset: number,
  ignoreContractIds: string[] | undefined,
  userId: string | undefined,
  privateUser: PrivateUser | undefined
) {
  const now = Date.now()
  const baseQuery = () => [
    select(contractColumnsToSelect),
    from('contracts'),
    where('(close_time is null or close_time > $1)', [now]),
    where('resolution_time is null'),
    where(`visibility = 'public'`),
    where('deleted = false'),
    where(`outcome_type not in ('STONK', 'BOUNTIED_QUESTION')`),
    (ignoreContractIds?.length ?? 0) > 0 &&
      where(`id not in ($1:list)`, [ignoreContractIds]),
    privateUser && privateUserBlocksSql(privateUser),
    order('importance_score desc'),
    lim(limit, offset),
  ]

  const [trendingContracts, followedContracts] = await Promise.all([
    pg.map(renderSql(...baseQuery()), [], convertContract),
    userId
      ? pg.map(
          renderSql(
            ...baseQuery(),
            where(
              `creator_id in (select follow_id from user_follows where user_id = $1)`,
              [userId]
            )
          ),
          [],
          convertContract
        )
      : Promise.resolve([] as Contract[]),
  ])

  const contracts = uniqBy(
    [...followedContracts, ...trendingContracts],
    (c) => c.id
  )
  const followedIds = new Set(followedContracts.map((c) => c.id))

  return {
    contracts,
    idsToReason: Object.fromEntries(
      contracts.map((c) => [
        c.id,
        followedIds.has(c.id) ? 'followed' : 'trending',
      ])
    ),
  }
}
