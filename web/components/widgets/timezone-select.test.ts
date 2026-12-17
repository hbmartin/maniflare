import { expect, test } from 'vitest'

import { listedTimezones } from './timezone-select'

test('offers UTC alongside the browser’s regional timezones', () => {
  const zones = listedTimezones()
  expect(zones).toContain('UTC')
  expect(zones).toContain('America/Los_Angeles')
  expect(zones.filter((zone) => zone === 'UTC')).toHaveLength(1)
})
