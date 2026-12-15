import { keyBy, sortBy, sumBy } from 'lodash'

import type { AnalyticsPeriod, AnalyticsReport, RouteHealth } from 'common/api/admin-types'
import { DAY_MS, HOUR_MS } from 'common/util/time'
import { EVENT_COLUMNS } from 'shared/analytics'
import { METRIC_COLUMNS } from 'shared/metrics'

// Admin → Analytics' queries: Workers Analytics Engine's two datasets, read
// through the Analytics SQL binding (ADR 0007). The dataset's column names
// come from the maps their writers use, so a query and its write can't drift.
//
// Analytics Engine keeps a sample of the points when they come fast: each
// point kept stands for `sampleInterval` of them. The binding weighs count(),
// countIf(), sum() and sumIf() by it already, so they're used as they are.
// Quantiles take the weight as an argument. A sampled dataset refuses max();
// argMax(x, x) is the same. A query that renames a column can be ordered by
// an aggregate but not by a column, so those are sorted here.

type Report = Extract<AnalyticsReport, { available: true }>
type Params = Record<string, string>

/** Runs one query; rows come back as JSON, numbers sometimes as strings. */
export type RunQuery = (query: string, params: Params) => Promise<Record<string, unknown>[]>

/** The datasets the Worker writes (wrangler.jsonc), unless configured otherwise. */
export const DEFAULT_DATASETS = { events: 'maniflare_events', metrics: 'maniflare_metrics' }
export type Datasets = typeof DEFAULT_DATASETS
/** A dataset name the queries can quote: it goes into the SQL as it is. */
const DATASET_NAME = /^[a-z][a-z0-9_]{0,62}$/

const SAMPLE_INTERVAL = 'sampleInterval'

const DAYS: Record<AnalyticsPeriod, number> = { day: 1, week: 7, month: 30 }

const e = EVENT_COLUMNS
const m = METRIC_COLUMNS

const COUNT = 'count()'
const countIf = (condition: string) => `countIf(${condition})`
const sum = (column: string) => `sum(${column})`
const max = (column: string) => `argMax(${column}, ${column})`
const maxInterval = `${max(SAMPLE_INTERVAL)} AS maxInterval`
const quantile = (level: number, column: string) =>
  `quantileExactWeighted(${level})(${column}, ${SAMPLE_INTERVAL})`

/**
 * The SQL of each of the report's queries. The period is one of three
 * literals and the datasets checked names; the User is a parameter.
 */
export function analyticsQueries(
  period: AnalyticsPeriod,
  userId?: string,
  datasets: Datasets = DEFAULT_DATASETS
) {
  for (const name of Object.values(datasets))
    if (!DATASET_NAME.test(name)) throw new Error(`Not a dataset name: ${name}`)
  const EVENTS = `events.analyticsEngine."${datasets.events}"`
  const METRICS = `events.analyticsEngine."${datasets.metrics}"`
  const since = `timestamp >= NOW() - INTERVAL '${DAYS[period]}' DAY`
  const bucket = period === 'day' ? 'toStartOfHour(timestamp)' : 'toStartOfDay(timestamp)'
  const eventUser = userId ? ` AND ${e.userId} = $user` : ''
  const metricUser = userId ? ` AND ${m.userId} = $user` : ''
  const kind = (k: string) => `${since} AND ${m.kind} = '${k}'`
  // Every route: the names are endpoints and page routes, a bounded set.
  const health = (k: string, user: string) => `
    SELECT ${m.name} AS name, ${COUNT} AS requests,
      ${countIf(`${m.status} >= 400 AND ${m.status} < 500`)} AS clientErrors,
      ${countIf(`${m.status} >= 500`)} AS serverErrors,
      ${quantile(0.5, m.durationMs)} AS p50Ms,
      ${quantile(0.95, m.durationMs)} AS p95Ms, ${maxInterval}
    FROM ${METRICS} WHERE ${kind(k)}${user}
    GROUP BY name ORDER BY requests DESC`
  // Whether any point of the period was sampled, whoever it was for: a
  // member's own points may be the ones left out.
  const sampling = (dataset: string) => `
    SELECT ${maxInterval} FROM ${dataset} WHERE ${since}`
  return {
    eventActivity: `
      SELECT ${bucket} AS time, ${COUNT} AS events, ${maxInterval}
      FROM ${EVENTS} WHERE ${since}${eventUser}
      GROUP BY time ORDER BY time`,
    // Members' requests: the API's, from signed-in Users.
    requestActivity: `
      SELECT ${bucket} AS time, ${COUNT} AS requests,
        COUNT(DISTINCT ${m.userId}) AS members, ${maxInterval}
      FROM ${METRICS} WHERE ${kind('api')} AND ${m.userId} != ''${metricUser}
      GROUP BY time ORDER BY time`,
    events: `
      SELECT ${e.name} AS name, ${COUNT} AS count, COUNT(DISTINCT ${e.userId}) AS members,
        ${maxInterval}
      FROM ${EVENTS} WHERE ${since}${eventUser}
      GROUP BY name ORDER BY count DESC LIMIT 20`,
    eventSampling: sampling(EVENTS),
    metricSampling: sampling(METRICS),
    api: health('api', metricUser),
    // Renders aren't by User: the API requests they make are.
    pages: userId ? undefined : health('page', ''),
    jobs: userId
      ? undefined
      : `
      SELECT ${m.name} AS name,
        ${countIf(`${m.outcome} != 'busy'`)} AS runs,
        ${countIf(`${m.outcome} = 'failed'`)} AS failed,
        ${countIf(`${m.outcome} = 'deferred'`)} AS deferred,
        ${countIf(`${m.outcome} = 'busy'`)} AS busy, ${maxInterval}
      FROM ${METRICS} WHERE ${kind('job')}
      GROUP BY name`,
    // How long the runs took. A busy firing found the last run still going
    // and didn't run.
    jobDurations: userId
      ? undefined
      : `
      SELECT ${m.name} AS name, ${quantile(0.95, m.durationMs)} AS p95Ms, ${maxInterval}
      FROM ${METRICS} WHERE ${kind('job')} AND ${m.outcome} != 'busy'
      GROUP BY name`,
    emails: userId
      ? undefined
      : `
      SELECT ${m.name} AS name, ${m.outcome} AS outcome, ${COUNT} AS count, ${maxInterval}
      FROM ${METRICS} WHERE ${kind('email')}
      GROUP BY name, outcome`,
    realtime: `
      SELECT ${m.name} AS name, ${m.outcome} AS outcome, ${COUNT} AS count,
        ${sum(m.count)} AS total, ${max(m.count)} AS peak, ${maxInterval}
      FROM ${METRICS} WHERE ${kind('realtime')}${metricUser}
      GROUP BY name, outcome`,
  }
}

/** Reads the report for `period`, and for one User when `userId` is given. */
export async function analyticsReport(
  run: RunQuery,
  period: AnalyticsPeriod,
  userId?: string,
  datasets?: Datasets
): Promise<Report> {
  const queries = analyticsQueries(period, userId, datasets)
  const params: Params = userId ? { user: userId } : {}
  const rows = (query: string | undefined) => (query ? run(query, params) : Promise.resolve([]))
  const resultSets = await Promise.all([
    rows(queries.eventActivity),
    rows(queries.requestActivity),
    rows(queries.events),
    rows(queries.api),
    rows(queries.pages),
    rows(queries.jobs),
    rows(queries.jobDurations),
    rows(queries.emails),
    rows(queries.realtime),
    // A dataset-wide probe can also flag missing points in a member's report.
    run(queries.eventSampling, {}),
    run(queries.metricSampling, {}),
  ])
  const [eventActivity, requestActivity, events, api, pages, jobs, jobDurations, emails, realtime] =
    resultSets
  const durations = keyBy(jobDurations, (r) => String(r.name))
  return {
    available: true,
    period,
    // Read-time sampling can differ from one query to the next.
    sampled: resultSets.some((set) => set.some((row) => num(row.maxInterval) > 1)),
    activity: mergeActivity(eventActivity, requestActivity, period, Date.now()),
    events: events.map((r) => ({
      name: String(r.name),
      count: num(r.count),
      members: num(r.members),
    })),
    api: api.map(routeHealth),
    pages: pages.map(routeHealth),
    jobs: sortBy(jobs, (r) => String(r.name)).map((r) => ({
      name: String(r.name),
      runs: num(r.runs),
      failed: num(r.failed),
      deferred: num(r.deferred),
      busy: num(r.busy),
      p95Ms: finiteNumber(durations[String(r.name)]?.p95Ms),
    })),
    emails: sortBy(
      emails,
      (r) => String(r.name),
      (r) => String(r.outcome)
    ).map((r) => ({
      name: String(r.name),
      outcome: String(r.outcome),
      count: num(r.count),
    })),
    realtime: realtimeTotals(realtime),
  }
}

/** A number from a JSON value: 64-bit integers arrive as strings. */
const finiteNumber = (value: unknown) => {
  if (value == null) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

const num = (value: unknown) => finiteNumber(value) ?? 0

/** Epoch milliseconds from a UTC DateTime, "2026-12-14 13:00:00". */
export function parseTime(value: unknown) {
  const text = String(value)
  const iso = text.includes('T') ? text : text.replace(' ', 'T')
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`)
}

const routeHealth = (r: Record<string, unknown>): RouteHealth => ({
  name: String(r.name),
  requests: num(r.requests),
  clientErrors: num(r.clientErrors),
  serverErrors: num(r.serverErrors),
  p50Ms: num(r.p50Ms),
  p95Ms: num(r.p95Ms),
})

function mergeActivity(
  events: Record<string, unknown>[],
  requests: Record<string, unknown>[],
  period: AnalyticsPeriod,
  now: number
) {
  const byTime = new Map<number, Report['activity'][number]>()
  const at = (time: number) => {
    let bucket = byTime.get(time)
    if (!bucket) {
      bucket = { time, events: 0, members: 0, requests: 0 }
      byTime.set(time, bucket)
    }
    return bucket
  }
  // Every hour or day of the period, recorded or not, so a chart's columns
  // are evenly spaced in time. Days are UTC days, as toStartOfDay counts.
  const step = period === 'day' ? HOUR_MS : DAY_MS
  const first = Math.floor((now - DAYS[period] * DAY_MS) / step) * step
  for (let time = first; time <= now; time += step) at(time)
  for (const r of events) at(parseTime(r.time)).events = num(r.events)
  for (const r of requests) {
    const bucket = at(parseTime(r.time))
    bucket.requests = num(r.requests)
    bucket.members = num(r.members)
  }
  return [...byTime.values()].filter((b) => Number.isFinite(b.time)).sort((a, b) => a.time - b.time)
}

function realtimeTotals(rows: Record<string, unknown>[]): Report['realtime'] {
  const find = (name: string, outcome?: string) =>
    rows.filter((r) => r.name === name && (outcome === undefined || r.outcome === outcome))
  const total = (list: Record<string, unknown>[], key: string) => sumBy(list, (r) => num(r[key]))
  return {
    connects: total(find('connect', 'accepted'), 'count'),
    refused: total(find('connect', 'refused'), 'count'),
    closes: total(find('close'), 'count'),
    subscribes: total(find('subscribe'), 'count'),
    broadcasts: total(find('broadcast'), 'count'),
    framesSent: total(find('broadcast'), 'total'),
    peakSockets: Math.max(0, ...find('sweep').map((r) => num(r.peak))),
  }
}
