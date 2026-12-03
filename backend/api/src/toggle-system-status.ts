import { APIError, APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { isAdmin } from 'shared/helpers/auth'

export const toggleSystemTradingStatus: APIHandler<
  'toggle-system-trading-status'
> = async ({ token }, auth) => {
  if (!isAdmin(auth)) {
    throw new APIError(403, 'Only admins can toggle system status')
  }

  const pg = createSupabaseDirectClient()
  // Use upsert pattern: insert with false (disabled) if not exists, or toggle if exists
  // This way, first toggle when row doesn't exist will disable the feature
  const result = await pg.one(
    `INSERT INTO system_trading_status (token, status)
     VALUES ($1, false)
     ON CONFLICT (token) DO UPDATE SET status = NOT system_trading_status.status
     RETURNING status`,
    [token]
  )

  return { status: !!result.status }
}

// A token with no row trades normally.
export const getSystemTradingStatus: APIHandler<
  'get-system-trading-status'
> = async () => {
  const rows = await createSupabaseDirectClient().manyOrNone<{
    token: string
    status: boolean
  }>(`select token, status from system_trading_status`)
  const status = (token: string) =>
    rows.find((r) => r.token === token)?.status ?? true
  return { MANA: !!status('MANA'), LOAN: !!status('LOAN') }
}
