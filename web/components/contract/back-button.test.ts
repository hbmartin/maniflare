import assert from 'node:assert/strict'
import { test } from 'node:test'

import { previousPageIsOurs } from './back-button'

const origin = 'https://maniflare.test'
const here = { referrer: '', origin }

test('the Navigation API: a page of ours before this one', () => {
  assert.equal(
    previousPageIsOurs({ ...here, index: 1, previousUrl: `${origin}/home` }),
    true
  )
  // An entry whose URL isn't given still counts: it is on our origin.
  assert.equal(previousPageIsOurs({ ...here, index: 2 }), true)
})

test('the Navigation API: nothing of ours before this one', () => {
  // A link opened from an email, or a tab whose earlier entries are off-site.
  assert.equal(
    previousPageIsOurs({ ...here, index: 0, referrer: `${origin}/home` }),
    false
  )
})

test('a sign-in step before this one is no page to go back to', () => {
  for (const step of ['/sign-in?next=%2Fhome', '/onboarding?next=%2Fhome'])
    assert.equal(
      previousPageIsOurs({ ...here, index: 1, previousUrl: origin + step }),
      false
    )
})

test('without the Navigation API, the referrer stands in', () => {
  assert.equal(
    previousPageIsOurs({ ...here, referrer: `${origin}/alice/market` }),
    true
  )
  assert.equal(previousPageIsOurs({ ...here, index: -1, referrer: '' }), false)
  assert.equal(
    previousPageIsOurs({ ...here, referrer: 'https://twitter.com/post' }),
    false
  )
  // Sign-in replaced its own entry, but a page reached from it still has it
  // as its referrer.
  for (const step of ['/sign-in?next=%2Fhome', '/onboarding'])
    assert.equal(
      previousPageIsOurs({ ...here, referrer: origin + step }),
      false
    )
})
