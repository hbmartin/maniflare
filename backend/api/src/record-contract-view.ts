import { APIError, APIHandler } from 'api/helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { ValidatedAPIParams } from 'common/api/schema'
import { MINUTE_MS } from 'common/util/time'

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

  const now = Date.now()
  const upsert = `insert into user_contract_views as ucv (user_id, contract_id, $3:name, $4:name)
       values ($1, $2, $5, 1)
       on conflict (user_id, contract_id) do update set $3:name = excluded.$3:name,
                                                        $4:name = ucv.$4:name + excluded.$4:name
       where $1 is null
          or ucv.$3:name is null
          or ucv.$3:name < $5 - ${MINUTE_MS}`
  const values = [userId ?? null, contractId, tsColumn, countColumn, now]
  if (kind !== 'page') {
    await pg.none(upsert, values)
    return
  }

  // Check the cooldown before changing the per-User row. Both writes use the
  // same timestamp and commit together, including for concurrent page views.
  await pg.multi(
    `update contracts set view_count = view_count + 1
       where id = $2 and not exists (
         select 1 from user_contract_views where user_id = $1 and contract_id = $2
           and last_page_view_ts >= $5 - ${MINUTE_MS}
       );
     ${upsert}`,
    values
  )
}
