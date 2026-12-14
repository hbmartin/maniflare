import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, test, vi } from 'vitest'

import type { Contract } from 'common/contract'
import { setInstanceTimezoneSource } from 'common/instance-timezone'
import { DAY_MS, HOUR_MS } from 'common/util/time'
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

function status(closeTime: number, resolvedAt?: number) {
  const contract = {
    outcomeType: 'BINARY',
    closeTime,
    resolutionTime: resolvedAt,
    isResolved: resolvedAt != null,
    uniqueBettorCount: 1,
  } as Contract
  return renderToStaticMarkup(<ContractSummaryStats contract={contract} isClosed={false} />)
}

test('the server gives the club deadline, including the year and the applicable time zone', () => {
  const closeTime = Date.parse('2027-01-01T07:59:00Z')
  setInstanceTimezoneSource(() => 'America/Los_Angeles')
  const pacific = status(closeTime)
  assert.match(pacific, /Closes/)
  assert.match(pacific, /2027-01-01T07:59:00.000Z/)
  assert.match(pacific, /Dec 31, 2026, 11:59 PM PST/)
  setInstanceTimezoneSource(() => 'America/New_York')
  assert.match(status(closeTime), /Jan 1, 2027, 2:59 AM EST/)
})

test('a resolved market reports resolution time including the daylight-saving offset', () => {
  setInstanceTimezoneSource(() => 'America/Los_Angeles')
  const time = Date.parse('2026-11-01T08:30:00Z')
  assert.match(status(time), /Nov 1, 2026, 1:30 AM PDT/)
  const resolved = status(time, time + HOUR_MS)
  assert.match(resolved, /Resolved/)
  assert.match(resolved, /Nov 1, 2026, 1:30 AM PST/)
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
