// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { onTestFinished, test } from 'vitest'

import { QuestionTemplatePicker } from './question-template-picker'
import type { QuestionTemplate } from './question-templates'

function render(selected: QuestionTemplate['id'] | undefined, picked: QuestionTemplate[]) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() =>
    root.render(<QuestionTemplatePicker selected={selected} onPick={(t) => picked.push(t)} />)
  )
  onTestFinished(() => {
    act(() => root.unmount())
    host.remove()
  })
  return host
}

test('offers the four templates as a labelled group, each named as it reads', () => {
  const host = render(undefined, [])
  const group = host.querySelector('[role="group"]')
  const label = document.getElementById(group?.getAttribute('aria-labelledby') ?? '')
  assert.equal(label?.textContent, 'Start from a template')
  const buttons = [...host.querySelectorAll('button')]
  assert.deepEqual(
    buttons.map((b) => [b.textContent, b.getAttribute('aria-label')]),
    [
      ['Will ___ by ___?', 'Will blank by blank?'],
      ['How many ___?', 'How many blank?'],
      ['Who will ___?', 'Who will blank?'],
      ['When will ___?', 'When will blank?'],
    ]
  )
  for (const button of buttons) {
    assert.equal(button.type, 'button')
    assert.equal(button.getAttribute('aria-pressed'), 'false')
  }
})

test('marks the chosen template, and reports a pick', () => {
  const picked: QuestionTemplate[] = []
  const host = render('who-will', picked)
  const buttons = [...host.querySelectorAll('button')]
  assert.deepEqual(
    buttons.map((b) => b.getAttribute('aria-pressed')),
    ['false', 'false', 'true', 'false']
  )
  act(() => buttons[1].click())
  assert.deepEqual(
    picked.map((t) => t.id),
    ['how-many']
  )
})
