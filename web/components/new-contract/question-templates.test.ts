import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  BLANK,
  canReplaceQuestion,
  firstBlank,
  formatWorkLost,
  hasBlank,
  hasFormatWork,
  lostSentence,
  isTemplateRules,
  QUESTION_TEMPLATES,
  spokenPattern,
} from './question-templates'

test('the four templates, in order, each with its own answer format', () => {
  assert.deepEqual(
    QUESTION_TEMPLATES.map((t) => [t.pattern, t.outcomeType]),
    [
      ['Will ___ by ___?', 'BINARY'],
      ['How many ___?', 'MULTI_NUMERIC'],
      ['Who will ___?', 'MULTIPLE_CHOICE'],
      ['When will ___?', 'DATE'],
    ]
  )
  assert.equal(new Set(QUESTION_TEMPLATES.map((t) => t.id)).size, 4)
})

test('each example is a whole question of its template’s shape', () => {
  for (const { pattern, example } of QUESTION_TEMPLATES) {
    assert.ok(!hasBlank(example), example)
    assert.ok(example.startsWith(pattern.slice(0, pattern.indexOf(BLANK))), example)
    assert.match(example, /\?$/)
  }
})

test('each template starts the rules with a whole sentence, nothing left to fill in', () => {
  for (const { rules } of QUESTION_TEMPLATES) {
    assert.ok(!hasBlank(rules), rules)
    assert.match(rules, /^Resolves .+\.$/)
    assert.ok(isTemplateRules(rules))
    assert.ok(isTemplateRules('  ' + rules + '\n'))
  }
  assert.equal(isTemplateRules('Resolves YES if Grandma visits.'), false)
  assert.equal(isTemplateRules(''), false)
})

test('a screen reader hears "blank" for each blank', () => {
  assert.equal(spokenPattern(QUESTION_TEMPLATES[0]), 'Will blank by blank?')
  assert.equal(spokenPattern(QUESTION_TEMPLATES[2]), 'Who will blank?')
})

test('the first blank is found to type over, and a filled question has none', () => {
  assert.deepEqual(firstBlank('Will ___ by ___?'), [5, 8])
  assert.deepEqual(firstBlank('Will Grandma visit by ___?'), [22, 25])
  assert.equal(firstBlank('Will Grandma visit by June?'), undefined)
  assert.equal(hasBlank('Will Grandma visit by ___?'), true)
  assert.equal(hasBlank('Will Grandma visit by June?'), false)
})

test('a template replaces an empty or untouched question, never the Member’s words', () => {
  assert.equal(canReplaceQuestion(''), true)
  assert.equal(canReplaceQuestion('   '), true)
  for (const { pattern } of QUESTION_TEMPLATES) assert.equal(canReplaceQuestion(pattern), true)
  assert.equal(canReplaceQuestion('Will Grandma visit by ___?'), false)
  assert.equal(canReplaceQuestion('Will it snow on Sunday?'), false)
})

const draft = (fields: Partial<Parameters<typeof formatWorkLost>[0]>) => ({
  outcomeType: 'MULTIPLE_CHOICE' as const,
  answers: [] as string[],
  ...fields,
})

test('a template that changes the format names what it would clear', () => {
  const choices = draft({
    answers: ['Ada', 'Grace', '', 'Alan', 'Linus'],
    answerProbs: [40, 30, 0, 20, 10],
  })
  assert.deepEqual(formatWorkLost(choices, 'BINARY'), [
    'your 4 answers',
    'the starting chances you set',
  ])
  assert.equal(
    lostSentence(formatWorkLost(choices, 'BINARY')),
    'Your 4 answers and the starting chances you set will be cleared.'
  )
  assert.deepEqual(formatWorkLost(draft({ answers: ['Ada', ''] }), 'DATE'), ['your answer'])

  const count = draft({
    outcomeType: 'MULTI_NUMERIC',
    answers: ['0-10', '10-20'],
    minString: '0',
    maxString: '20',
    unit: 'pancakes',
  })
  // Ranges are worked out from the range, so they aren't the Member's own.
  assert.deepEqual(formatWorkLost(count, 'MULTIPLE_CHOICE'), ['the range', 'the unit'])
  assert.equal(lostSentence(['the range', 'the unit']), 'The range and the unit will be cleared.')
  // A date market keeps the range, though not the unit.
  assert.deepEqual(formatWorkLost(count, 'DATE'), ['the unit'])
})

test('an empty draft, or one already in the format, loses nothing', () => {
  assert.equal(hasFormatWork(draft({ answers: ['', ''] }), 'BINARY'), false)
  assert.equal(hasFormatWork(draft({ answers: ['Ada', 'Grace'] }), 'MULTIPLE_CHOICE'), false)
  assert.equal(hasFormatWork(draft({ outcomeType: 'BINARY' }), 'MULTI_NUMERIC'), false)
  assert.equal(hasFormatWork(draft({ outcomeType: null }), 'DATE'), false)
})
