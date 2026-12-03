import { APIHandler } from 'api/helpers/endpoint'
import { DAY_MS } from 'common/util/time'
import { createSupabaseDirectClient } from 'shared/supabase/init'

/** The start (UTC) of the last day the User viewed a market. */
export const getUserLastActiveTime: APIHandler<
  'get-user-last-active-time'
> = async (body) => {
  const { userId } = body
  const pg = createSupabaseDirectClient()

  const result = await pg.one<{ last_view: number | null }>(
    `select max(max(
       coalesce(last_card_view_ts, 0),
       coalesce(last_page_view_ts, 0),
       coalesce(last_promoted_view_ts, 0)
     )) as last_view
     from user_contract_views
     where user_id = $1`,
    [userId]
  )
  const lastView = result.last_view
  return {
    lastActiveTime: lastView ? lastView - (lastView % DAY_MS) : null,
  }
}
