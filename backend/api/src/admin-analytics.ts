import { throwErrorIfNotAdmin } from 'shared/helpers/auth'
import { log } from 'shared/monitoring/log'
import { getContext } from 'shared/runtime/context'
import { analyticsReport, DEFAULT_DATASETS } from './analytics/queries'
import type { APIHandler } from './helpers/endpoint'

// Admin → Analytics: what Workers Analytics Engine recorded, read through the
// Analytics SQL binding. The local scripts skip the binding because Wrangler
// can supply a remote-only stub even when remote bindings are disabled.

const REMOTE_ONLY = /needs to be run remotely/i

export const adminAnalytics: APIHandler<'admin-analytics'> = async ({ period, userId }, auth) => {
  throwErrorIfNotAdmin(auth)
  const { env } = getContext()
  if (env.ANALYTICS_SQL_DISABLED === 'true') return { available: false, reason: 'unbound' }
  const sql = env.ANALYTICS_SQL
  if (!sql) return { available: false, reason: 'unbound' }
  // The datasets this instance writes (scripts/generate-production-config.mjs).
  const datasets = {
    events: env.ANALYTICS_EVENTS_DATASET?.trim() || DEFAULT_DATASETS.events,
    metrics: env.ANALYTICS_METRICS_DATASET?.trim() || DEFAULT_DATASETS.metrics,
  }
  try {
    return await analyticsReport(
      async (query, params) => (await sql.query({ query, params })).data,
      period,
      userId,
      datasets
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (REMOTE_ONLY.test(message)) return { available: false, reason: 'unbound' }
    log.warn('Analytics query failed', { err })
    return { available: false, reason: 'failed', message: message.slice(0, 500) }
  }
}
