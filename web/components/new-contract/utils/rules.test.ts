import assert from 'node:assert/strict'
import { test } from 'vitest'

import { QUESTION_TEMPLATES } from '../question-templates'
import { canReplaceRules, hasRules, rulesForNewFormat } from './rules'

const starter = QUESTION_TEMPLATES[0].rules

test('empty rules, blank lines and spaces are no rules', () => {
  assert.equal(hasRules(undefined), false)
  assert.equal(hasRules(''), false)
  assert.equal(hasRules('  \n\n '), false)
})

test('text or a lone link counts as rules', () => {
  assert.equal(hasRules('Resolves YES if it rains.'), true)
  assert.equal(hasRules('https://club.example/media/rules.png'), true)
})

test('a template fills empty rules, or replaces its own untouched ones', () => {
  assert.equal(canReplaceRules(undefined), true)
  assert.equal(canReplaceRules('\n'), true)
  for (const { rules } of QUESTION_TEMPLATES) {
    assert.equal(canReplaceRules(rules), true)
    assert.equal(canReplaceRules(rules + '\n'), true)
  }
})

test('the Member’s own rules stay', () => {
  assert.equal(canReplaceRules(starter + ' I’ll check the calendar.'), false)
  assert.equal(canReplaceRules('My own rules.'), false)
  assert.equal(canReplaceRules(starter + '\nMore.'), false)
  assert.equal(canReplaceRules(starter + '\nhttps://club.example/media/a.png'), false)
})

test('a starter doesn’t follow the question to another answer format', () => {
  for (const { rules } of QUESTION_TEMPLATES) {
    assert.equal(rulesForNewFormat(rules), '')
    assert.equal(rulesForNewFormat(rules + '\n'), '')
  }
  assert.equal(rulesForNewFormat(undefined), '')
  assert.equal(rulesForNewFormat('  '), '')
})

test('rules the Member wrote stay through a change of format', () => {
  const own = starter + ' I’ll check the calendar.'
  assert.equal(rulesForNewFormat(own), own)
  assert.equal(rulesForNewFormat('My own rules.'), 'My own rules.')
})
