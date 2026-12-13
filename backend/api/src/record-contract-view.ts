import { APIError, APIHandler } from 'api/helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { ValidatedAPIParams } from 'common/api/schema'

const VIEW_COLUMNS = {
  card: ['last_card_view_ts', 'card_views'],
  promoted: ['last_promoted_view_ts', 'promoted_views'],
  page: ['last_page_view_ts', 'page_views'],
} as const

export const recordContractView: APIHandler<'record-contract-view'> = async (
  body,
  auth
) => {
  const { userId } = body
  if (userId !== auth?.uid) {
    throw new APIError(401, 'Can only insert views for own user ID.')
  }

  // Each request records its own view after responding. A queue shared by
  // the isolate's requests would be drained inside one request's waitUntil,
  // and once that was cut off the queue would stop for good.
  return {
    result: { status: 'success' },
    continue: () => recordView(body),
  }
}

const recordView = async (view: ValidatedAPIParams<'record-contract-view'>) => {
  const { userId, kind, contractId } = view
  const [tsColumn, countColumn] = VIEW_COLUMNS[kind]
  const pg = createSupabaseDirectClient()

  // Returns the count only when the view counts: the same User's views of the
  // same Market within a minute are one view.
  const count = await pg.oneOrNone(
    `insert into user_contract_views as ucv (user_id, contract_id, $3:name, $4:name)
       values ($1, $2, $5, 1)
       on conflict (user_id, contract_id) do update set $3:name = excluded.$3:name,
                                                        $4:name = ucv.$4:name + excluded.$4:name
       where $1 is null
          or ucv.$3:name is null
          or ucv.$3:name < $5 - 60000
          returning $4:name as count`,
    [userId ?? null, contractId, tsColumn, countColumn, Date.now()],
    (r) => r?.count
  )
  if (!count || kind !== 'page') return
  await pg.none(
    `update contracts set view_count = view_count + 1 where id = $1`,
    [contractId]
  )
}
