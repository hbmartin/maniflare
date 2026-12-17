import { describe, expect, it } from 'vitest'

import {
  MAX_PAGE_CHART_POINTS,
  base64toPoints,
  pointsToBase64,
  thinLines,
  thinToLimit,
} from './chart'

// A small repeatable random number generator.
const makeRandom = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}

// A busy market's line: a bet every minute, wandering between 1% and 99%.
const walk = (count: number, seed = 7) => {
  const random = makeRandom(seed)
  let y = 0.5
  return Array.from({ length: count }, (_, i) => {
    y = Math.min(0.99, Math.max(0.01, y + (random() - 0.5) / 10))
    return { x: 1_700_000_000_000 + i * 60_000, y }
  })
}

const lowest = (points: { y: number }[]) => Math.min(...points.map((p) => p.y))
const highest = (points: { y: number }[]) => Math.max(...points.map((p) => p.y))

describe('thinToLimit', () => {
  it('keeps a line that fits as it is', () => {
    const points = walk(MAX_PAGE_CHART_POINTS)
    expect(thinToLimit(points, MAX_PAGE_CHART_POINTS)).toBe(points)
  })

  it('cuts a long line to the limit, keeping its highs and lows and the last bet exactly', () => {
    for (const count of [501, 2_000, 50_000]) {
      const points = walk(count, count)
      // A spike that lasts one bet must survive.
      points[Math.floor(count / 3)] = { ...points[Math.floor(count / 3)], y: 0.999 }
      points[Math.floor((2 * count) / 3)] = { ...points[Math.floor((2 * count) / 3)], y: 0.001 }
      const thinned = thinToLimit(points, MAX_PAGE_CHART_POINTS)

      expect(thinned.length).toBeLessThanOrEqual(MAX_PAGE_CHART_POINTS)
      expect(thinned[0]).toBe(points[0])
      expect(thinned.at(-1)).toBe(points.at(-1))
      expect(lowest(thinned)).toBe(lowest(points))
      expect(highest(thinned)).toBe(highest(points))
      // Only points that were there, in time order.
      expect(thinned.every((p) => points.includes(p))).toBe(true)
      expect(thinned.every((p, i) => i === 0 || thinned[i - 1].x <= p.x)).toBe(true)
    }
  })

  it('keeps the extremes of every stretch, so a dip anywhere shows', () => {
    const points = walk(10_000)
    const thinned = thinToLimit(points, MAX_PAGE_CHART_POINTS)
    // Any tenth of the line keeps its own low and high.
    for (let start = 0; start < points.length; start += 1_000) {
      const stretch = points.slice(start, start + 1_000)
      const kept = thinned.filter((p) => p.x >= stretch[0].x && p.x <= stretch.at(-1)!.x)
      expect(kept.length).toBeGreaterThan(0)
      // Each run of 80 points keeps its low and high, so the thinned line goes
      // as low and as high as the runs inside the stretch do.
      expect(lowest(kept)).toBeLessThanOrEqual(lowest(stretch.slice(100, 900)))
      expect(highest(kept)).toBeGreaterThanOrEqual(highest(stretch.slice(100, 900)))
    }
  })

  it('handles limits too small for a stretch', () => {
    const points = walk(50)
    expect(thinToLimit(points, 0)).toEqual([])
    expect(thinToLimit(points, 1)).toEqual([points[49]])
    expect(thinToLimit(points, 3)).toEqual([points[0], points[49]])
    expect(thinToLimit(points, 4).length).toBeLessThanOrEqual(4)
    expect(thinToLimit([], 10)).toEqual([])
  })
})

describe('thinLines', () => {
  it('keeps the lines to the limit in all', () => {
    const lines = { a: walk(3_000, 1), b: walk(3_000, 2), c: walk(3_000, 3) }
    const thinned = thinLines(lines, MAX_PAGE_CHART_POINTS)
    const total = Object.values(thinned).reduce((sum, line) => sum + line.length, 0)
    expect(total).toBeLessThanOrEqual(MAX_PAGE_CHART_POINTS)
    for (const id of ['a', 'b', 'c'] as const) {
      expect(thinned[id].at(-1)).toBe(lines[id].at(-1))
      expect(lowest(thinned[id])).toBe(lowest(lines[id]))
      expect(highest(thinned[id])).toBe(highest(lines[id]))
    }
  })

  it('gives what a short line leaves to the others', () => {
    const lines = { quiet: walk(10, 1), busy: walk(5_000, 2) }
    const thinned = thinLines(lines, MAX_PAGE_CHART_POINTS)
    expect(thinned.quiet).toBe(lines.quiet)
    // More than an even split's 250.
    expect(thinned.busy.length).toBeGreaterThan(MAX_PAGE_CHART_POINTS / 2)
    expect(thinned.busy.length + thinned.quiet.length).toBeLessThanOrEqual(MAX_PAGE_CHART_POINTS)
  })

  it('keeps lines that fit as they are', () => {
    const lines = { a: walk(100, 1), b: walk(200, 2) }
    expect(thinLines(lines, MAX_PAGE_CHART_POINTS)).toEqual(lines)
    expect(thinLines({}, MAX_PAGE_CHART_POINTS)).toEqual({})
  })
})

describe('pointsToBase64', () => {
  it('writes the same base64url as Node, and reads back', () => {
    const points = Array.from(
      { length: 5000 },
      (_, i) => [1_700_000_000_000 + i * 60_000, Math.sin(i) / 2 + 0.5] as const
    )
    const encoded = pointsToBase64(points)
    const floats = new Float64Array(points.flatMap((p) => [p[0], p[1]]))
    expect(encoded).toBe(Buffer.from(floats.buffer).toString('base64url'))
    expect(base64toPoints(encoded)).toEqual(points.map(([x, y]) => ({ x, y })))
    expect(pointsToBase64([])).toBe('')
  })
})
