import { describe, expect, it } from 'vitest'

import { netWorthHistory } from './home'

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
