import { useEffect, useState } from 'react'

import type { AnalyticsPeriod, AnalyticsReport } from 'common/api/admin-types'
import { api } from 'web/lib/api/api'

/**
 * Admin → Analytics' report for `period`, and for one member when `userId`
 * is given. Only the report asked for shows: while another member's or
 * period's loads, there is none. Each time the page opens it reads afresh,
 * and `retry` reads again after a failure.
 */
export function useAnalyticsReport(
  period: AnalyticsPeriod,
  userId: string | undefined,
  enabled: boolean
) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    key: string
    report?: AnalyticsReport
    error?: string
  }>()
  const key = JSON.stringify([period, userId ?? null, attempt])

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    api('admin-analytics', { period, userId }).then(
      (report) => {
        if (!cancelled) setResult({ key, report })
      },
      (error: unknown) => {
        if (!cancelled)
          setResult({ key, error: error instanceof Error ? error.message : String(error) })
      }
    )
    return () => {
      cancelled = true
    }
  }, [enabled, key])

  const current = result?.key === key ? result : undefined
  return {
    report: current?.report,
    error: current?.error,
    loading: enabled && !current,
    retry: () => setAttempt((n) => n + 1),
  }
}
