import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  BLANK,
  canReplaceQuestion,
  firstBlank,
  hasBlank,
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
