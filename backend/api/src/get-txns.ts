import { convertTxn } from 'common/db/convert'
import { APIHandler } from 'api/helpers/endpoint'
import { toPublicTxn } from 'common/public-txn'
import { isAdmin, type Actor } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  from,
  limit,
  orderBy,
  renderSql,
  select,
  where,
} from 'shared/supabase/sql-builder'

export const getTxns: APIHandler<'txns'> = async (props, auth) => {
  return await getTxnsMain(props, auth)
}

// A txn on an unlisted market (it pays to or from the market, or names it)
// is left out unless the viewer is one of its Users or an Admin.
const ON_UNLISTED_MARKET = `exists (
  select 1 from contracts c
  where c.visibility != 'public'
    and c.id in (txns.from_id, txns.to_id, txns.data ->> '$.data.contractId')
)`

export const getTxnsMain = async (
  props: {
    token?: string
    offset: number
    limit: number
    before?: number
    after?: number
    toId?: string
    fromId?: string
    category?: string
    ignoreCategories?: string[]
  },
  viewer: Actor | undefined
) => {
  const {
    token,
    offset,
    limit: limitValue,
    before,
    after,
    toId,
    fromId,
    category,
    ignoreCategories,
  } = props

  // Every txn on this instance moves mana.
  if (token && token !== 'M$') return []

  const pg = createSupabaseDirectClient()

  const query = renderSql(
    select('*'),
    from('txns'),
    before && where('created_time < ${before}', { before: before }),
    after && where('created_time > ${after}', { after: after }),
    toId && where('to_id = ${toId}', { toId }),
    fromId && where('from_id = ${fromId}', { fromId }),
    category && where('category = ${category}', { category }),
    ignoreCategories && where('category not in ($1:list)', [ignoreCategories]),
    !isAdmin(viewer) &&
      where(
        `(from_id = \${uid} or to_id = \${uid} or not ${ON_UNLISTED_MARKET})`,
        { uid: viewer?.uid ?? '' }
      ),
    orderBy('created_time desc, rowid desc'),
    limit(limitValue, offset)
  )

  return await pg.map(query, [], (row) => toPublicTxn(convertTxn(row)))
}
