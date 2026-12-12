import assert from 'node:assert/strict'
import { test } from 'node:test'

import { APIError, untilSignedOut } from 'web/lib/api/api'
import { isSigningOut, markSigningOut } from 'web/lib/auth/signing-out'

const unauthorized = () => new APIError(401, 'Sign in to continue')

// Settles to 'pending' if `promise` hasn't settled after a few turns.
const state = (promise: Promise<unknown>) =>
  Promise.race([
    promise.then(
      () => 'resolved',
      () => 'rejected'
    ),
    new Promise((resolve) => setTimeout(() => resolve('pending'), 20)),
  ])

// One test, in order: the flag only ever turns on.
test('a 401 rejects until the page signs out, then stays pending', async () => {
  assert.equal(isSigningOut(), false)
  await assert.rejects(untilSignedOut(Promise.reject(unauthorized())), {
    code: 401,
  })
  assert.equal(await untilSignedOut(Promise.resolve('ok')), 'ok')

  markSigningOut()
  assert.equal(await state(untilSignedOut(Promise.reject(unauthorized()))), 'pending')
  // Anything else still settles as it would.
  assert.equal(await untilSignedOut(Promise.resolve('ok')), 'ok')
  await assert.rejects(
    untilSignedOut(Promise.reject(new APIError(500, 'Broken'))),
    { code: 500 }
  )
  await assert.rejects(untilSignedOut(Promise.reject(new Error('Offline'))), {
    message: 'Offline',
  })
})
