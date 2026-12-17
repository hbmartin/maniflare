import assert from 'node:assert/strict'
import { test } from 'vitest'

import { QUESTION_TEMPLATES } from '../question-templates'
import { canReplaceRules, hasRules } from './rules'

const paragraph = (...content: object[]) => ({ type: 'paragraph', content })
const text = (value: string, marks?: object[]) => ({ type: 'text', text: value, marks })
const doc = (...content: object[]) => ({ type: 'doc', content })
const starter = QUESTION_TEMPLATES[0].rules

test('empty rules, blank lines and spaces are no rules', () => {
  assert.equal(hasRules(undefined), false)
  assert.equal(hasRules(doc()), false)
  assert.equal(hasRules(doc(paragraph())), false)
  assert.equal(
    hasRules(doc(paragraph(), paragraph(text('  ')), paragraph({ type: 'hardBreak' }))),
    false
  )
})

test('text, an image or an embed counts as rules', () => {
  assert.equal(hasRules(doc(paragraph(text('Resolves YES if it rains.')))), true)
  assert.equal(hasRules(doc({ type: 'image', attrs: { src: '/rules.png' } })), true)
  assert.equal(hasRules(doc(paragraph({ type: 'mention', attrs: { id: 'u1' } }))), true)
})

test('a template fills empty rules, or replaces its own untouched ones', () => {
  assert.equal(canReplaceRules(undefined), true)
  assert.equal(canReplaceRules(doc(paragraph())), true)
  for (const { rules } of QUESTION_TEMPLATES)
    assert.equal(canReplaceRules(doc(paragraph(text(rules)))), true)
})

test('the Member’s own rules stay', () => {
  assert.equal(canReplaceRules(doc(paragraph(text(starter + ' I’ll check the calendar.')))), false)
  assert.equal(canReplaceRules(doc(paragraph(text('My own rules.')))), false)
  // The starter, plus something the Member added or changed.
  assert.equal(canReplaceRules(doc(paragraph(text(starter)), paragraph(text('More.')))), false)
  assert.equal(
    canReplaceRules(doc(paragraph(text(starter)), { type: 'image', attrs: { src: '/a.png' } })),
    false
  )
  assert.equal(canReplaceRules(doc(paragraph(text(starter, [{ type: 'bold' }])))), false)
})
