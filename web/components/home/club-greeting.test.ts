import { describe, expect, it } from 'vitest'

import type { CardMarket } from 'common/api/market-card'
import type { NeedsYou } from 'common/home'
import { DAY_MS, HOUR_MS } from 'common/util/time'

import { clubLine, salutation } from './club-greeting'

// 2027-01-15, 8 AM in UTC.
const now = 1_800_000_000_000
const timeZone = 'UTC'

const market = (props: Partial<CardMarket> & { change?: number }): CardMarket =>
  ({
    id: props.id ?? 'm',
    slug: 'm',
    question: props.question ?? 'Will it snow on Christmas?',
    creatorId: 'c',
    creatorName: 'C',
    creatorUsername: 'c',
    visibility: 'public',
    createdTime: props.createdTime ?? now - 3 * DAY_MS,
    closeTime: props.closeTime,
    mechanism: 'cpmm-1',
    isResolved: props.isResolved ?? false,
    uniqueBettorCount: 3,
    revision: 1,
    value: { kind: 'chance', probability: 0.4, change: props.change ?? 0 },
  }) as CardMarket

describe('the greeting', () => {
  it('says good morning to bedtime', () => {
    expect([5, 11, 12, 16, 17, 21, 22, 2].map(salutation)).toEqual([
      'Morning',
      'Morning',
      'Afternoon',
      'Afternoon',
      'Evening',
      'Evening',
      'Up late',
      'Up late',
    ])
  })
})

describe('the club’s line', () => {
  it('asks for the Member’s call first, naming who waits', () => {
    const needsYou = {
      toResolve: [{ question: 'Will the Chargers win?', waiting: 3 }],
    } as unknown as NeedsYou
    expect(clubLine({ needsYou, markets: [market({ change: 20 })], now, timeZone })).toBe(
      '“Will the Chargers win?” is closed and 3 members are waiting on your call.'
    )
  })

  it('names the biggest swing of five points or more, on a market a day old', () => {
    const markets = [
      market({ id: 'a', question: 'Small move?', change: 4 }),
      market({ id: 'b', question: 'Big drop?', change: -12 }),
      market({ id: 'c', question: 'New today?', change: 30, createdTime: now - HOUR_MS }),
    ]
    expect(clubLine({ needsYou: undefined, markets, now, timeZone })).toBe(
      '“Big drop?” dropped 12 points today.'
    )
  })

  it('then the next market to close this week', () => {
    const markets = [
      market({ id: 'a', question: 'Later?', closeTime: now + 5 * DAY_MS }),
      market({ id: 'b', question: 'Tomorrow?', closeTime: now + DAY_MS + HOUR_MS }),
    ]
    expect(clubLine({ needsYou: undefined, markets, now, timeZone })).toBe(
      '“Tomorrow?” closes tomorrow. Get your bets in.'
    )
  })

  it('counts days on the Member’s calendar, not in 24 hours', () => {
    // 11 PM in New York; the market closes half an hour after midnight there.
    const late = Date.parse('2027-01-15T23:00:00-05:00')
    const closing = (closeTime: number, zone: string) =>
      clubLine({
        needsYou: undefined,
        markets: [market({ closeTime })],
        now: late,
        timeZone: zone,
      })
    const soon = late + 90 * 60_000
    expect(closing(soon, 'America/New_York')).toBe(
      '“Will it snow on Christmas?” closes tomorrow. Get your bets in.'
    )
    // It's already the 16th in UTC, and so is the close.
    expect(closing(soon, 'UTC')).toBe(
      '“Will it snow on Christmas?” closes today. Get your bets in.'
    )
    expect(closing(late + 30 * 60_000, 'America/New_York')).toMatch(/closes today/)
  })

  it('and otherwise a nudge, cutting long titles at a word', () => {
    expect(clubLine({ needsYou: undefined, markets: [], now, timeZone })).toMatch(/^Fresh markets/)
    const long = 'Will Grandma Jo finally beat everyone at Monopoly this Christmas Eve?'
    const line = clubLine({
      needsYou: undefined,
      markets: [market({ question: long, change: 9 })],
      now,
      timeZone,
    })
    expect(line).toBe('“Will Grandma Jo finally beat everyone at…” jumped 9 points today.')
  })
})
