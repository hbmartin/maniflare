import { test } from 'vitest'
import assert from 'node:assert/strict'

import { API } from 'common/api/schema'
import { getAnte } from 'common/economy'
import { validateContractForm, validateDeadline } from 'web/lib/validation/contract-validation'
import { getAnteAnswerCount } from './get-ante-answer-count'
import { restoreMarketDraft } from './linked-market-state'

const data = {
  question: 'Who wins?',
  outcomeType: 'MULTIPLE_CHOICE' as const,
  answers: ['Blue', 'Red'],
  closeDate: '2099-10-15',
  neverCloses: false,
  selectedGroups: [],
  visibility: 'public' as const,
  liquidityTier: 100,
  savedAt: 1000,
}

test('the funding preview counts only named answers and an automatic Other', () => {
  const answers = ['Red', 'Blue', 'Green', 'Gold', '', '  ']
  assert.equal(getAnte('MULTIPLE_CHOICE', getAnteAnswerCount(answers, 'DISABLED', true), 100), 100)
  assert.equal(getAnte('MULTIPLE_CHOICE', getAnteAnswerCount(answers, 'ANYONE', true), 100), 125)
  assert.equal(getAnte('MULTIPLE_CHOICE', getAnteAnswerCount(answers, 'ANYONE', false), 100), 100)
})

test('invalid local timestamps and duplicate choices have actionable errors', () => {
  assert.ok(validateDeadline('2099-02-30', '23:59'))
  assert.ok(validateDeadline('2099-02-28', ''))
  assert.ok(validateDeadline('2000-02-28', '11:30', true))
  assert.equal(validateDeadline('2099-02-28', '23:59'), undefined)
  assert.equal(validateDeadline(undefined, undefined, true), undefined)
  assert.ok(validateContractForm({ ...data, answers: ['Blue', '  blue '] }).errors.answers)
  assert.ok(
    validateContractForm({
      ...data,
      outcomeType: 'POLL',
      pollType: 'multi-select',
      maxSelections: 3,
    }).errors.maxSelections
  )
  assert.equal(validateContractForm(data).isValid, true)
})

test('rules count their characters, as the server does', () => {
  const lines = (count: number) => Array.from({ length: count }, () => 'x'.repeat(99)).join('\n')
  // 160 lines of 99, with 159 line breaks: 15,999 characters, under 16,000.
  assert.equal(
    validateContractForm({ ...data, description: lines(160) }).errors.description,
    undefined
  )
  assert.ok(validateContractForm({ ...data, description: lines(162) }).errors.description)
})

test('saving and reopening a draft keeps odds and cost independent from the current form', () => {
  const parsed = API['save-market-draft'].props.parse({
    data: {
      ...data,
      answerProbs: [60, 40],
      shouldAnswersSumToOne: false,
      addAnswersMode: 'ONLY_CREATOR',
    },
  }).data
  const previous = { ...data, liquidityTier: 100000 }
  const restored = restoreMarketDraft(previous, {
    ...parsed,
    visibility: 'public',
    answers: parsed.answers ?? [],
  })
  assert.equal(restored.liquidityTier, 100)
  assert.deepEqual(restored.answerProbs, [60, 40])
  assert.equal(restored.addAnswersMode, 'ONLY_CREATOR')
  assert.equal(restored.shouldAnswersSumToOne, false)
  assert.equal(
    restoreMarketDraft(previous, { ...data, liquidityTier: undefined }).liquidityTier,
    100
  )
})
