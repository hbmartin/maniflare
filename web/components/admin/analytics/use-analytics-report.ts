import { useEffect, useState } from 'react'

import type { AnalyticsPeriod, AnalyticsReport } from 'common/api/admin-types'
import { api } from 'web/lib/api/api'

/**
 * Reads a fresh report for the mounted period and member. The report panel
 * is keyed by that selection so revisiting it starts with an empty result.
 */
export function useAnalyticsReport(period: AnalyticsPeriod, userId?: string) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    attempt: number
    report?: AnalyticsReport
    error?: string
  }>()

  useEffect(() => {
    let cancelled = false
    api('admin-analytics', { period, userId }).then(
      (report) => {
        if (!cancelled) setResult({ attempt, report })
      },
      (error: unknown) => {
        if (!cancelled)
          setResult({ attempt, error: error instanceof Error ? error.message : String(error) })
      }
    )
    return () => {
      cancelled = true
    }
  }, [period, userId, attempt])

  const current = result?.attempt === attempt ? result : undefined
  return {
    report: current?.report,
    error: current?.error,
    retry: () => setAttempt((n) => n + 1),
  }
}
