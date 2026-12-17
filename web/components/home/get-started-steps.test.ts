import assert from 'node:assert/strict'
import { test } from 'vitest'

import { DEFAULT_AVATAR_URL } from 'common/user'
import { checklistSteps, hasPhoto } from './get-started-steps'

test('the checklist offers the invite step only when the Member may invite', () => {
  const checklist = { bet: true, comment: false, create: false, invite: null }
  assert.deepEqual(
    checklistSteps(checklist, false).map((s) => s.key),
    ['bet', 'comment', 'create', 'photo']
  )
  const steps = checklistSteps({ ...checklist, invite: true }, true)
  assert.deepEqual(
    steps.map((s) => [s.key, s.done]),
    [
      ['bet', true],
      ['comment', false],
      ['create', false],
      ['photo', true],
      ['invite', true],
    ]
  )
})

test('the checklist leaves out the steps a ban blocks', () => {
  const steps = checklistSteps({ bet: null, comment: false, create: null, invite: null }, false)
  assert.deepEqual(
    steps.map((s) => s.key),
    ['comment', 'photo']
  )
})

test('the default picture is no photo', () => {
  assert.equal(hasPhoto({ avatarUrl: DEFAULT_AVATAR_URL }), false)
  assert.equal(hasPhoto({ avatarUrl: '' }), false)
  assert.equal(hasPhoto({ avatarUrl: 'https://example.test/me.png' }), true)
})
