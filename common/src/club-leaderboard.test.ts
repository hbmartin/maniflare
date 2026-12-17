import { describe, expect, it } from 'vitest'

import { rankChanges, rankScores, startOfMonthMs } from './club-leaderboard'

describe('rankScores', () => {
  it('ranks best first by exact value: only exactly equal scores share a rank', () => {
    const ranked = rankScores([
      { userId: 'c', score: -20 },
      { userId: 'b', score: 0 },
      { userId: 'a', score: 50.2 },
      { userId: 'd', score: 0.4 },
      { userId: 'e', score: 0 },
    ])
    expect(ranked.map((r) => [r.userId, r.rank])).toEqual([
      ['a', 1],
      // 0.4 shows as Ṁ0 but is more than 0.
      ['d', 2],
      ['b', 3],
      ['e', 3],
      ['c', 5],
    ])
  })

  it('separates figures that show the same whole Mana', () => {
    const rank = (scores: number[]) =>
      rankScores(scores.map((score, i) => ({ userId: String(i), score }))).map((r) => r.rank)
    expect(rank([10.4, 10.1])).toEqual([1, 2])
    expect(rank([-1.4, -1.5])).toEqual([1, 2])
    expect(rank([0, -0.5])).toEqual([1, 2])
  })

  it('ties sums that differ only in floating-point noise', () => {
    const ranked = rankScores([
      { userId: 'a', score: 0.1 + 0.2 },
      { userId: 'b', score: 0.3 },
    ])
    expect(ranked.map((r) => r.rank)).toEqual([1, 1])
  })

  it('ties scores by their value to a millionth of a Mana, not by closeness to a neighbour', () => {
    const rank = (scores: number[]) =>
      rankScores(scores.map((score, i) => ({ userId: String(i), score }))).map((r) => r.rank)
    // A few billionths apart: one score, whether or not another lies between.
    expect(rank([10, 10 - 0.8e-9, 10 - 1.6e-9])).toEqual([1, 1, 1])
    expect(rank([10, 10 - 1.6e-9])).toEqual([1, 1])
    // Each a hair below the last, but the run spans more than a millionth.
    const run = rank(Array.from({ length: 3000 }, (_, i) => 10 - i * 0.9e-9))
    expect(run[0]).toBe(1)
    expect(run.at(-1)).toBeGreaterThan(1)
    // More than a millionth apart: separate scores.
    expect(rank([10, 10 - 2e-6, 10 - 4e-6])).toEqual([1, 2, 3])
    expect(rank([-10, -10 - 2e-6])).toEqual([1, 2])
  })

  it('gives a large group of equal scores one rank, in one pass', () => {
    const zeros = Array.from({ length: 50_000 }, (_, i) => ({ userId: `z${i}`, score: 0 }))
    const ranked = rankScores([{ userId: 'top', score: 5 }, ...zeros, { userId: 'low', score: -1 }])
    expect(ranked[0].rank).toBe(1)
    expect(ranked.slice(1, -1).every((r) => r.rank === 2)).toBe(true)
    expect(ranked.at(-1)?.rank).toBe(50_002)
  })

  it('keeps each entry’s other fields', () => {
    expect(rankScores([{ userId: 'a', score: 1, hasBets: true }])).toEqual([
      { userId: 'a', score: 1, hasBets: true, rank: 1 },
    ])
  })
})

describe('rankChanges', () => {
  it('counts places risen as positive and leaves new Members null', () => {
    expect(
      rankChanges(
        [
          { userId: 'a', rank: 1 },
          { userId: 'b', rank: 2 },
          { userId: 'c', rank: 3 },
        ],
        [
          { userId: 'b', rank: 1 },
          { userId: 'a', rank: 3 },
        ]
      )
    ).toEqual({ a: 2, b: -1, c: null })
  })
})

describe('startOfMonthMs', () => {
  it('finds the first of the month in the Member’s timezone', () => {
    expect(startOfMonthMs(new Date('2026-12-16T12:00:00Z'), 'UTC')).toBe(
      Date.parse('2026-12-01T00:00:00Z')
    )
    // Still November in Los Angeles at 03:00 UTC on December 1.
    expect(startOfMonthMs(new Date('2026-12-01T03:00:00Z'), 'America/Los_Angeles')).toBe(
      Date.parse('2026-11-01T07:00:00Z')
    )
    // Already December in Tokyo at 20:00 UTC on November 30.
    expect(startOfMonthMs(new Date('2026-11-30T20:00:00Z'), 'Asia/Tokyo')).toBe(
      Date.parse('2026-11-30T15:00:00Z')
    )
  })

  it('crosses a daylight saving change', () => {
    // New York left daylight saving on November 1, 2026.
    expect(startOfMonthMs(new Date('2026-11-20T12:00:00Z'), 'America/New_York')).toBe(
      Date.parse('2026-11-01T04:00:00Z')
    )
    expect(startOfMonthMs(new Date('2026-03-31T12:00:00Z'), 'America/New_York')).toBe(
      Date.parse('2026-03-01T05:00:00Z')
    )
  })
})
