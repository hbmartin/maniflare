import { describe, expect, it } from 'vitest'

import { readableEventName } from './event-label'

describe('readableEventName', () => {
  it('names the common events as what the member did', () => {
    expect(readableEventName('bet')).toBe('Placed a bet')
    expect(readableEventName('view market')).toBe('Opened a market')
    expect(readableEventName('Watch Market')).toBe('Followed a market')
    expect(readableEventName('view notifications page')).toBe('Opened Inbox')
  })

  it('reads a page view as opening the page', () => {
    expect(readableEventName('view admin page')).toBe('Opened admin page')
    expect(readableEventName('view user performance page')).toBe('Opened member performance page')
  })

  it('turns dashes into spaces, and the glossary’s words in', () => {
    expect(readableEventName('toggle-hide-api-trades-filter')).toBe('Toggle hide api bets filter')
    expect(readableEventName('click category pill on market')).toBe('Click category pill on market')
    expect(readableEventName('graph user trades from bets tab')).toBe(
      'Graph member bets from bets tab'
    )
    expect(readableEventName('reset form v2')).toBe('Reset form')
  })

  it('keeps a name it has nothing to change', () => {
    expect(readableEventName('First day result')).toBe('First day result')
    expect(readableEventName('  ')).toBe('  ')
  })
})
