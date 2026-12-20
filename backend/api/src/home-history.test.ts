import { describe, expect, it } from 'vitest'

import { HISTORY_DAYS } from 'common/home'
import { historyEnds, netWorthHistory } from './home'

describe('a Member’s Net worth history', () => {
  it('is the last snapshot at or before each day’s end, then now', () => {
    const ends = [10, 20, 30]
    const snapshots = [
      { ts: 15, net_worth: 1100.4 },
      { ts: 20, net_worth: 1200 },
      { ts: 25, net_worth: 900 },
    ]
    expect(netWorthHistory(ends, 1000, snapshots, 950.6)).toEqual([1000, 1200, 900, 951])
  })

  it('starts from the first snapshot, or now, with none before', () => {
    expect(netWorthHistory([10, 20], undefined, [{ ts: 15, net_worth: 500 }], 600)).toEqual([
      500, 500, 600,
    ])
    expect(netWorthHistory([10, 20], undefined, [], 600)).toEqual([600, 600, 600])
  })
})

describe('the days a Net worth history ends', () => {
  it('are local midnights, across a clock change', () => {
    // US clocks went back an hour on Nov 1, 2026: that day was 25 hours long.
    const timeZone = 'America/New_York'
    const ends = historyEnds(Date.parse('2026-11-05T15:00:00Z'), timeZone)
    expect(ends).toHaveLength(HISTORY_DAYS)
    const local = (time: number) =>
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(time)
    expect(ends.map(local)).toEqual(
      [23, 24, 25, 26, 27, 28, 29, 30, 31]
        .map((d) => `10/${d}, 00:00`)
        .concat([1, 2, 3, 4, 5].map((d) => `11/0${d}, 00:00`))
    )
    expect(ends.at(-1)! - ends.at(-2)!).toBe(24 * 3600_000)
    // Nov 1, the day the clocks went back.
    expect(ends[10] - ends[9]).toBe(25 * 3600_000)
  })
})
