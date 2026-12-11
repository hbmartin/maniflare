import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

import { trackBackHistoryScript } from 'web/lib/back-history'

import { previousPageIsOurs } from './back-button'

const origin = 'https://maniflare.test'
const here = { referrer: '', origin, historyLength: 2 }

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

test('client-side history takes precedence over the original referrer', () => {
  assert.equal(previousPageIsOurs({ ...here, recordedPath: '/home' }), true)
  const referred = { ...here, referrer: `${origin}/home` }
  assert.equal(previousPageIsOurs({ ...referred, recordedPath: null }), false)
  assert.equal(
    previousPageIsOurs({ ...referred, recordedPath: '/onboarding' }),
    false
  )
  assert.equal(previousPageIsOurs({ ...referred, historyLength: 1 }), false)
})

test('an auth-like username is a page of ours', () => {
  const pathname = '/onboardingfan/market'
  assert.equal(
    previousPageIsOurs({ ...here, index: 1, previousUrl: origin + pathname }),
    true
  )
  assert.equal(previousPageIsOurs({ ...here, recordedPath: pathname }), true)
})

test('the inline tracker carries the predecessor through a router replacement', () => {
  const states = runInNewContext(`
    const location = { origin: 'https://maniflare.test', pathname: '/home' }
    const history = {
      state: null,
      length: 1,
      pushState(state, unused, url) {
        this.state = state
        this.length++
        location.pathname = url
      },
      replaceState(state, unused, url) {
        this.state = state
        location.pathname = url
      }
    }
    const document = { referrer: 'https://maniflare.test/another-tab' }
    const window = { history, location, dispatchEvent() {} }
    class Event {}
    ${trackBackHistoryScript}
    history.replaceState({ key: 'home' }, '', '/home')
    const first = history.state
    history.pushState({ key: 'profile' }, '', '/profile')
    history.replaceState({ key: 'updated' }, '', '/updated')
    JSON.stringify([first, history.state])
  `)
  assert.deepEqual(JSON.parse(states), [
    { key: 'home', maniflarePreviousPath: null },
    { key: 'updated', maniflarePreviousPath: '/home' },
  ])
})
