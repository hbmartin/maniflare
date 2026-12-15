import { describe, expect, it, vi } from 'vitest'

import { runWithContext } from 'shared/runtime/context'
import type { Env } from 'shared/runtime/env'
import { dataPoint, METRIC_COLUMNS, recordMetric, truncateBytes } from './metrics'

// The data points metrics become, in maniflare_metrics' columns.

const writer = () => {
  const writeDataPoint = vi.fn()
  return { env: { METRICS: { writeDataPoint } } as unknown as Env, writeDataPoint }
}

describe('recordMetric', () => {
  it('writes each field to its column', () => {
    const { env, writeDataPoint } = writer()
    env.CF_VERSION_METADATA = { id: 'v1', tag: 'abc123', timestamp: '' }
    runWithContext({ env, waitUntil: () => {}, cf: { colo: 'SJC', country: 'US' } }, () =>
      recordMetric({
        kind: 'api',
        name: 'bet',
        outcome: '200',
        status: 200,
        userId: 'u1',
        source: 'browser',
        durationMs: 12.5,
        cold: true,
      })
    )
    expect(writeDataPoint).toHaveBeenCalledWith({
      indexes: ['api:bet'],
      blobs: ['api', 'bet', '200', 'u1', 'browser', 'SJC', 'US', 'abc123'],
      doubles: [12.5, 0, 1, 200],
    })
  })

  it('names the columns the queries read', () => {
    expect(METRIC_COLUMNS).toMatchObject({
      kind: 'blob1',
      name: 'blob2',
      userId: 'blob4',
      version: 'blob8',
      durationMs: 'double1',
      status: 'double4',
    })
  })

  it('takes the env it is given outside a runtime context', () => {
    const { env, writeDataPoint } = writer()
    recordMetric({ kind: 'realtime', name: 'connect', outcome: 'accepted' }, env)
    expect(writeDataPoint).toHaveBeenCalledOnce()
  })

  it('does nothing without the binding', () => {
    expect(() => recordMetric({ kind: 'job', name: 'x', outcome: 'done' })).not.toThrow()
    runWithContext({ env: {} as Env, waitUntil: () => {} }, () =>
      recordMetric({ kind: 'job', name: 'x', outcome: 'done' })
    )
  })

  it("doesn't throw when the write does", () => {
    const { env, writeDataPoint } = writer()
    writeDataPoint.mockImplementation(() => {
      throw new Error('Too many data points')
    })
    expect(() => recordMetric({ kind: 'job', name: 'x', outcome: 'done' }, env)).not.toThrow()
  })
})

describe('dataPoint', () => {
  it('keeps the index within 96 bytes and each blob short', () => {
    const point = dataPoint({ kind: 'page', name: '/é'.repeat(200), outcome: '200' })
    expect(new TextEncoder().encode(point.indexes[0]).length).toBeLessThanOrEqual(96)
    expect(point.indexes[0]).not.toContain('�')
    expect(point.blobs[1].length).toBe(256)
    const bytes = point.blobs.reduce((n, b) => n + new TextEncoder().encode(b).length, 0)
    expect(bytes).toBeLessThan(16 * 1024)
  })

  it('writes 0 for a missing or unreadable number', () => {
    const point = dataPoint({ kind: 'job', name: 'x', outcome: 'busy', durationMs: NaN })
    expect(point.doubles).toEqual([0, 0, 0, 0])
  })
})

describe('truncateBytes', () => {
  it('cuts between characters', () => {
    expect(truncateBytes('abc', 96)).toBe('abc')
    expect(truncateBytes('aé', 2)).toBe('a')
    expect(truncateBytes('😀😀', 5)).toBe('😀')
  })
})
