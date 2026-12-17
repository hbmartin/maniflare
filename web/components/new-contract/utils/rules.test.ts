import assert from 'node:assert/strict'
import { test } from 'vitest'

import { hasRules } from './rules'

const paragraph = (...content: object[]) => ({ type: 'paragraph', content })
const text = (value: string, marks?: object[]) => ({ type: 'text', text: value, marks })
const doc = (...content: object[]) => ({ type: 'doc', content })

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
