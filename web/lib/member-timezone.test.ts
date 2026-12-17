import assert from 'node:assert/strict'
import { test } from 'vitest'

import { readTimezoneCookie, TIMEZONE_COOKIE } from './member-timezone'

test('reads the timezone the browser saved, or one chosen in Settings', () => {
  assert.deepEqual(readTimezoneCookie(`a=1; ${TIMEZONE_COOKIE}=Europe%2FLondon; b=2`), {
    timeZone: 'Europe/London',
    chosen: false,
  })
  assert.deepEqual(readTimezoneCookie(`${TIMEZONE_COOKIE}=!Asia%2FTokyo`), {
    timeZone: 'Asia/Tokyo',
    chosen: true,
  })
})

test('ignores a missing, malformed or unknown timezone', () => {
  assert.equal(readTimezoneCookie(undefined), undefined)
  assert.equal(readTimezoneCookie('other=Europe%2FLondon'), undefined)
  assert.equal(readTimezoneCookie(`x${TIMEZONE_COOKIE}=Europe%2FLondon`), undefined)
  assert.equal(readTimezoneCookie(`${TIMEZONE_COOKIE}=%E0%A4%A`), undefined)
  assert.equal(readTimezoneCookie(`${TIMEZONE_COOKIE}=Mars%2FOlympus`), undefined)
})

test('gives the canonical name, and refuses names that are not timezones', () => {
  assert.deepEqual(readTimezoneCookie(`${TIMEZONE_COOKIE}=america%2Flos_angeles`), {
    timeZone: 'America/Los_Angeles',
    chosen: false,
  })
  for (const value of ['__proto__', 'constructor', 'toString', 'x'.repeat(100)])
    assert.equal(readTimezoneCookie(`${TIMEZONE_COOKIE}=${value}`), undefined, value)
})
