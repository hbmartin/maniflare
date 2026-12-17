import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, test, vi } from 'vitest'

import type { Contract } from 'common/contract'
import { setInstanceTimezoneSource } from 'common/instance-timezone'
import { DAY_MS, HOUR_MS } from 'common/util/time'
import { DateContext } from 'web/lib/member-timezone'
import { TimeRangePicker } from '../charts/time-range-picker'
import { ContractSummaryStats } from './contract-summary-stats'

vi.mock('./bountied-question', () => ({}))
vi.mock('./react-button', () => ({ ReactButton: () => null }))
vi.mock('./contract-details', () => ({}))
vi.mock('../moderation/mod-action', () => ({}))
vi.mock('web/hooks/use-user', () => ({
  usePrivateUser: () => undefined,
  useUser: () => undefined,
  isBlocked: () => false,
}))

afterEach(() => setInstanceTimezoneSource(() => undefined))

function status(closeTime: number, resolvedAt?: number, timeZone = 'America/Los_Angeles') {
  const contract = {
    outcomeType: 'BINARY',
    closeTime,
    resolutionTime: resolvedAt,
    isResolved: resolvedAt != null,
    uniqueBettorCount: 1,
  } as Contract
  const dates = {
    timeZone,
    renderedAt: Date.parse('2026-12-01T00:00:00Z'),
    chosen: false,
    chooseTimezone: () => {},
  }
  return renderToStaticMarkup(
    <DateContext.Provider value={dates}>
      <ContractSummaryStats contract={contract} isClosed={false} />
    </DateContext.Provider>
  )
}

test("the deadline is written in the Member's timezone", () => {
  const closeTime = Date.parse('2027-01-01T07:59:00Z')
  const pacific = status(closeTime)
  assert.match(pacific, /Closes/)
  assert.match(pacific, /2027-01-01T07:59:00.000Z/)
  assert.match(pacific, /Dec 31, 11:59 PM/)
  // Another year is written out.
  assert.match(status(closeTime, undefined, 'America/New_York'), /Jan 1, 2027, 2:59 AM/)
})

test('a resolved market says when, and no longer when it closes', () => {
  const time = Date.parse('2026-11-01T08:30:00Z')
  assert.match(status(time), /Closed.*Nov 1/)
  const resolved = status(time, time + HOUR_MS)
  assert.match(resolved, /Resolved/)
  assert.match(resolved, /2026-11-01T09:30:00.000Z/)
  assert.doesNotMatch(resolved, /Closes/)
})

test('market charts show only useful periods and retain the reset option when zoomed', () => {
  const periods = (age: number, custom = false) =>
    renderToStaticMarkup(
      <TimeRangePicker
        currentTimePeriod={custom ? 'custom' : 'allTime'}
        setCurrentTimePeriod={() => {}}
        availableOnly
        maxRange={age}
      />
    )
  assert.equal(periods(HOUR_MS - 1), '')
  assert.match(periods(HOUR_MS - 1, true), />ALL</)
  const day = periods(DAY_MS)
  assert.match(day, /Chart time range/)
  assert.match(day, />1D</)
  assert.doesNotMatch(day, />1[WM]</)
  assert.match(periods(31 * DAY_MS), />1M</)
})
