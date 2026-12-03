import { convertTxn } from 'common/db/convert'
import { APIHandler } from 'api/helpers/endpoint'
import { toPublicTxn } from 'common/public-txn'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  from,
  limit,
  orderBy,
  renderSql,
  select,
  where,
} from 'shared/supabase/sql-builder'

export const getTxns: APIHandler<'txns'> = async (props) => {
  return await getTxnsMain(props)
}

export const getTxnsMain = async (props: {
  token?: string
  offset: number
  limit: number
  before?: number
  after?: number
  toId?: string
  fromId?: string
  category?: string
  ignoreCategories?: string[]
}) => {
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
    orderBy('created_time desc, rowid desc'),
    limit(limitValue, offset)
  )

  return await pg.map(query, [], (row) => toPublicTxn(convertTxn(row)))
}
