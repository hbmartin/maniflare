import { log } from 'shared/monitoring/log'
import { tryGetContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'

// How the service runs: one Workers Analytics Engine data point per API
// request, page render, scheduled job run, email delivery and realtime
// operation, in the METRICS binding's dataset (maniflare_metrics). What
// members do, from track(), is in maniflare_events (shared/analytics.ts).
// Admin → Analytics reads both (api/analytics). See ADR 0007.
//
// Durations come from the Worker's clock, which moves only across I/O: they
// are time spent waiting on D1, KV and other services, not CPU time.

export type MetricKind = 'api' | 'page' | 'job' | 'email' | 'realtime'

export type Metric = {
  kind: MetricKind
  /** The endpoint, page route, job, email kind or realtime operation. */
  name: string
  /** An HTTP status, or what happened: done, failed, sent, accepted… */
  outcome: string
  userId?: string | null
  /** Who asked: browser, page or key for the API; document or data for pages. */
  source?: string
  durationMs?: number
  /** Frames sent, topics followed, delivery attempts. */
  count?: number
  /** The HTTP status, as a number. */
  status?: number
  /** The request that loaded the API in its isolate. */
  cold?: boolean
}

// The order of each list is the dataset's column order: blob1 is kind, and
// so on. Add new columns at the end, so data already written keeps its meaning.
const BLOBS = ['kind', 'name', 'outcome', 'userId', 'source', 'colo', 'country', 'version'] as const
const DOUBLES = ['durationMs', 'count', 'cold', 'status'] as const

type Column = (typeof BLOBS)[number] | (typeof DOUBLES)[number]

/** Each field's column in maniflare_metrics, for the queries that read it. */
export const METRIC_COLUMNS = Object.fromEntries([
  ...BLOBS.map((name, i) => [name, `blob${i + 1}`]),
  ...DOUBLES.map((name, i) => [name, `double${i + 1}`]),
]) as Record<Column, string>

/** An index is at most 96 bytes. */
const MAX_INDEX_BYTES = 96
/** Far under the 16 KB a data point's blobs may total. */
const MAX_BLOB_CHARS = 256

type MetricsEnv = Pick<Env, 'METRICS' | 'CF_VERSION_METADATA'>

/**
 * Records `metric`, in the background: writing doesn't wait or fail. Code
 * outside a runtime context (the Realtime object) passes its own `env`.
 */
export function recordMetric(metric: Metric, env: MetricsEnv | undefined = tryGetContext()?.env) {
  const dataset = env?.METRICS
  if (!dataset) return
  try {
    dataset.writeDataPoint(dataPoint(metric, env?.CF_VERSION_METADATA?.tag))
  } catch (err) {
    log.warn('metric not recorded', { kind: metric.kind, name: metric.name, err })
  }
}

/** The data point for `metric`. Exported for its tests. */
export function dataPoint(metric: Metric, version?: string) {
  const cf = tryGetContext()?.cf
  const blobs: Record<(typeof BLOBS)[number], string> = {
    kind: metric.kind,
    name: metric.name,
    outcome: metric.outcome,
    userId: metric.userId ?? '',
    source: metric.source ?? '',
    colo: cf?.colo ?? '',
    country: cf?.country ?? '',
    version: version ?? '',
  }
  const doubles: Record<(typeof DOUBLES)[number], number> = {
    durationMs: finite(metric.durationMs),
    count: finite(metric.count),
    cold: metric.cold ? 1 : 0,
    status: finite(metric.status),
  }
  return {
    indexes: [truncateBytes(`${metric.kind}:${metric.name}`, MAX_INDEX_BYTES)],
    blobs: BLOBS.map((column) => blobs[column].slice(0, MAX_BLOB_CHARS)),
    doubles: DOUBLES.map((column) => doubles[column]),
  }
}

const finite = (n: number | undefined) => (n !== undefined && Number.isFinite(n) ? n : 0)

const encoder = new TextEncoder()

/** The longest start of `text` that is at most `max` bytes in UTF-8. */
export function truncateBytes(text: string, max: number) {
  if (encoder.encode(text).length <= max) return text
  let out = ''
  let bytes = 0
  for (const char of text) {
    bytes += encoder.encode(char).length
    if (bytes > max) break
    out += char
  }
  return out
}

/** Milliseconds since `start`, a `performance.now()` reading. */
export const elapsedSince = (start: number) => performance.now() - start
