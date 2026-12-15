import { throwErrorIfNotAdmin } from 'shared/helpers/auth'
import { log } from 'shared/monitoring/log'
import { getContext } from 'shared/runtime/context'
import { analyticsReport } from './analytics/queries'
import type { APIHandler } from './helpers/endpoint'

// Admin → Analytics: what Workers Analytics Engine recorded, read through the
// Analytics SQL binding. Local development and the tests run without remote
// bindings, where the binding is missing or a stub that refuses every query;
// the report says so.

const REMOTE_ONLY = /needs to be run remotely/i

export const adminAnalytics: APIHandler<'admin-analytics'> = async ({ period, userId }, auth) => {
  throwErrorIfNotAdmin(auth)
  const sql = getContext().env.ANALYTICS_SQL
  if (!sql) return { available: false, reason: 'unbound' }
  try {
    return await analyticsReport(
      async (query, params) => (await sql.query({ query, params })).data,
      period,
      userId
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (REMOTE_ONLY.test(message)) return { available: false, reason: 'unbound' }
    log.warn('Analytics query failed', { err })
    return { available: false, reason: 'failed', message: message.slice(0, 500) }
  }
}
