import { APIHandler } from 'api/helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'

const VIEW_COLUMNS = {
  page: ['last_page_view_ts'],
  promoted: ['last_promoted_view_ts'],
  card: ['last_card_view_ts'],
} as const

export const getSeenMarketIds: APIHandler<'get-seen-market-ids'> = async (
  body,
  auth
) => {
  const { contractIds, since } = body
  if (contractIds.length === 0) return []
  const types = body.types ?? (['page', 'promoted', 'card'] as const)
  const pg = createSupabaseDirectClient()
  // The latest of the chosen kinds of view. SQLite's max() with one argument
  // is the aggregate, and with several, null if any is.
  const columns = types.map((t) => `coalesce(${VIEW_COLUMNS[t]}, 0)`)
  const lastView =
    columns.length === 1 ? columns[0] : `max(${columns.join(', ')})`
  return await pg.map(
    `select contract_id from user_contract_views
     where user_id = $1
     and contract_id in ($2:list)
     and $3:raw > $4`,
    [auth.uid, contractIds, lastView, since],
    (r) => r.contract_id
  )
}
