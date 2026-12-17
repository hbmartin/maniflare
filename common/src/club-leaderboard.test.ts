import { describe, expect, it } from 'vitest'

import { rankChanges, rankScores, startOfMonthMs } from './club-leaderboard'

describe('rankScores', () => {
  it('ranks best first, and Members showing the same Mana share a rank', () => {
    const ranked = rankScores([
      { userId: 'c', score: -20 },
      { userId: 'b', score: 0 },
      { userId: 'a', score: 50.2 },
      { userId: 'd', score: 0.4 },
    ])
    expect(ranked.map((r) => [r.userId, r.rank])).toEqual([
      ['a', 1],
      // 0.4 shows as Ṁ0, as 0 does.
      ['d', 2],
      ['b', 2],
      ['c', 4],
    ])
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
