import { describe, expect, it, vi } from 'vitest'

import { analyticsQueries, analyticsReport, parseTime, type RunQuery } from './queries'

// Admin → Analytics' queries, in the Analytics SQL API's dialect as the
// binding answers it: datasets by schema-qualified name, aggregates the
// binding weighs by sampleInterval itself, quantiles weighed explicitly, no
// max(), and no ORDER BY on a renamed column.

const allSql = (queries: Record<string, string | undefined>) =>
  Object.values(queries).filter((q): q is string => !!q)

describe('analyticsQueries', () => {
  it('leaves counts and sums to the binding to weigh, and weighs quantiles', () => {
    for (const sql of allSql(analyticsQueries('week'))) {
      // Weighing again would count a sampled point sampleInterval² times.
      expect(sql).not.toMatch(/sum\(sampleInterval|sumIf\(sampleInterval|\* sampleInterval/)
      expect(sql).not.toMatch(/\bmax\(/i)
      expect(sql).toContain('argMax(sampleInterval, sampleInterval) AS maxInterval')
      expect(sql).toMatch(/FROM events\.analyticsEngine\."maniflare_(events|metrics)"/)
      for (const quantile of sql.match(/quantile\w*\([^)]*\)\([^)]*\)/g) ?? [])
        expect(quantile).toMatch(/, sampleInterval\)$/)
    }
    expect(analyticsQueries('week').api).toContain('count() AS requests')
  })

  it("reads this instance's datasets, and only names it can quote", () => {
    const queries = analyticsQueries('day', undefined, {
      events: 'staging_events',
      metrics: 'staging_metrics',
    })
    expect(queries.events).toContain('events.analyticsEngine."staging_events"')
    expect(queries.api).toContain('events.analyticsEngine."staging_metrics"')
    expect(() =>
      analyticsQueries('day', undefined, { events: 'x"; DROP', metrics: 'staging_metrics' })
    ).toThrow(/dataset name/)
  })

  it('lists every route, and times only the job runs that ran', () => {
    const queries = analyticsQueries('week')
    expect(queries.api).not.toContain('LIMIT')
    expect(queries.pages).not.toContain('LIMIT')
    expect(queries.jobs).not.toContain('quantile')
    expect(queries.jobDurations).toContain(`blob3 != 'busy'`)
  })

  it("orders only by an aggregate's alias", () => {
    for (const sql of allSql(analyticsQueries('day'))) {
      const order = /ORDER BY (\w+)/.exec(sql)?.[1]
      if (order) expect(['time', 'count', 'requests']).toContain(order)
    }
  })

  it('looks back over the period, in hours for a day', () => {
    const day = analyticsQueries('day')
    expect(day.eventActivity).toContain(`INTERVAL '1' DAY`)
    expect(day.eventActivity).toContain('toStartOfHour(timestamp)')
    const month = analyticsQueries('month')
    expect(month.eventActivity).toContain(`INTERVAL '30' DAY`)
    expect(month.eventActivity).toContain('toStartOfDay(timestamp)')
  })

  it('filters by the User as a parameter, and skips what has no User', () => {
    const queries = analyticsQueries('week', "u1' OR '1'='1")
    expect(queries.events).toContain('blob2 = $user')
    expect(queries.api).toContain('blob4 = $user')
    expect(allSql(queries).join()).not.toContain("u1'")
    expect(queries.pages).toBeUndefined()
    expect(queries.jobs).toBeUndefined()
    expect(queries.emails).toBeUndefined()
  })
})

describe('analyticsReport', () => {
  const answers: Record<string, Record<string, unknown>[]> = {
    eventActivity: [
      { time: '2026-12-14 17:00:00', events: '72' },
      { time: '2026-12-14 16:00:00', events: 40 },
    ],
    requestActivity: [{ time: '2026-12-14 17:00:00', requests: 300, members: 3 }],
    events: [{ name: 'view home', count: '17', members: 1 }],
    api: [
      {
        name: 'bet',
        requests: 10,
        clientErrors: 1,
        serverErrors: 0,
        p50Ms: 12.5,
        p95Ms: 80,
      },
    ],
    pages: [],
    jobs: [
      { name: 'z-job', runs: 1, failed: 0, deferred: 0, busy: 0 },
      { name: 'a-job', runs: 2, failed: 1, deferred: 0, busy: 1 },
      { name: 'busy-job', runs: 0, failed: 0, deferred: 0, busy: 2 },
      { name: 'fast-job', runs: 1, failed: 0, deferred: 0, busy: 0 },
    ],
    jobDurations: [
      { name: 'a-job', p95Ms: 9 },
      { name: 'z-job', p95Ms: '5' },
      { name: 'fast-job', p95Ms: 0 },
    ],
    eventSampling: [{ maxInterval: 1 }],
    metricSampling: [{ maxInterval: '4' }],
    emails: [
      { name: 'new-comment', outcome: 'sent', count: 4 },
      { name: 'digest', outcome: 'retried', count: 1 },
    ],
    realtime: [
      { name: 'connect', outcome: 'accepted', count: 5, total: 0, peak: 0 },
      { name: 'connect', outcome: 'refused', count: 1, total: 0, peak: 0 },
      { name: 'broadcast', outcome: 'sent', count: 3, total: '42', peak: 20 },
      { name: 'sweep', outcome: 'open', count: 60, total: 120, peak: 4 },
    ],
  }

  it('reads each query into the report', async () => {
    const queries = analyticsQueries('day')
    const byQuery = new Map(Object.entries(queries).map(([name, sql]) => [sql, name]))
    const run: RunQuery = vi.fn(async (sql) => answers[byQuery.get(sql) ?? ''] ?? [])
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 14, 17, 30), toFake: ['Date'] })
    const report = await analyticsReport(run, 'day')
    vi.useRealTimers()
    // Every hour since this time yesterday, with or without points.
    expect(report.activity).toHaveLength(25)
    expect(report.activity[0]).toEqual({
      time: Date.UTC(2026, 11, 13, 17),
      events: 0,
      members: 0,
      requests: 0,
    })
    expect(report.activity.slice(-2)).toEqual([
      { time: Date.UTC(2026, 11, 14, 16), events: 40, members: 0, requests: 0 },
      { time: Date.UTC(2026, 11, 14, 17), events: 72, members: 3, requests: 300 },
    ])
    expect(report.events).toEqual([{ name: 'view home', count: 17, members: 1 }])
    expect(report.api[0]).toEqual(answers.api[0])
    expect(report.jobs).toEqual([
      { name: 'a-job', runs: 2, failed: 1, deferred: 0, busy: 1, p95Ms: 9 },
      { name: 'busy-job', runs: 0, failed: 0, deferred: 0, busy: 2, p95Ms: null },
      { name: 'fast-job', runs: 1, failed: 0, deferred: 0, busy: 0, p95Ms: 0 },
      { name: 'z-job', runs: 1, failed: 0, deferred: 0, busy: 0, p95Ms: 5 },
    ])
    expect(report.sampled).toBe(true)
    expect(report.emails.map((e) => e.name)).toEqual(['digest', 'new-comment'])
    expect(report.realtime).toEqual({
      connects: 5,
      refused: 1,
      closes: 0,
      subscribes: 0,
      broadcasts: 3,
      framesSent: 42,
      peakSockets: 4,
    })
    expect(run).toHaveBeenCalledTimes(11)
  })

  it('says whether any point was sampled', async () => {
    const run: RunQuery = vi.fn(async (sql) =>
      sql.includes('maxInterval') ? [{ maxInterval: 1 }] : []
    )
    expect((await analyticsReport(run, 'day')).sampled).toBe(false)
  })

  it("passes the User to every query it runs, but asks about sampling for everyone's points", async () => {
    const { eventSampling, metricSampling } = analyticsQueries('week', 'u1')
    const run: RunQuery = vi.fn(async () => [])
    await analyticsReport(run, 'week', 'u1')
    expect(run).toHaveBeenCalledTimes(7)
    for (const [sql, params] of vi.mocked(run).mock.calls)
      expect(params).toEqual(sql === eventSampling || sql === metricSampling ? {} : { user: 'u1' })
  })

  it('flags report rows sampled at a different tier from the dataset probes', async () => {
    const queries = analyticsQueries('day')
    const run: RunQuery = vi.fn(async (sql) => {
      if (sql === queries.api) return [{ ...answers.api[0], maxInterval: '4' }]
      if (sql === queries.eventSampling || sql === queries.metricSampling)
        return [{ maxInterval: 1 }]
      return []
    })
    const report = await analyticsReport(run, 'day')
    expect(report.sampled).toBe(true)
    expect(report.api).toEqual(answers.api)
  })
})

describe('parseTime', () => {
  it('reads a UTC DateTime', () => {
    expect(parseTime('2026-12-14 13:00:00')).toBe(Date.UTC(2026, 11, 14, 13))
    expect(parseTime('2026-12-14T13:00:00Z')).toBe(Date.UTC(2026, 11, 14, 13))
  })
})
