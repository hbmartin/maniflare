// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { onTestFinished, test } from 'vitest'

import { PublishWithoutRulesModal } from './publish-without-rules'

function render() {
  const calls: string[] = []
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() =>
    root.render(
      <PublishWithoutRulesModal
        onAddRules={() => calls.push('add rules')}
        onPublish={() => calls.push('publish')}
        onClose={() => calls.push('close')}
      />
    )
  )
  onTestFinished(() => {
    act(() => root.unmount())
    host.remove()
  })
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
  assert.ok(dialog)
  const button = (name: string) =>
    [...dialog.querySelectorAll('button')].find((b) => b.textContent === name)
  return { calls, dialog, button }
}

test('asks before publishing a market without rules, and says why they matter', () => {
  const { dialog, button } = render()
  assert.equal(dialog.getAttribute('aria-label'), 'Publish without rules?')
  assert.equal(dialog.querySelector('h2')?.textContent, 'Publish without rules?')
  assert.match(dialog.textContent ?? '', /Rules say how you’ll decide the result/)
  // The focus starts on Add rules, not on publishing.
  assert.ok(button('Add rules')?.hasAttribute('data-autofocus'))
  assert.equal(button('Publish anyway')?.hasAttribute('data-autofocus'), false)
})

test('Add rules and Publish anyway each do what they say', () => {
  const { calls, button } = render()
  act(() => button('Add rules')?.click())
  act(() => button('Publish anyway')?.click())
  assert.deepEqual(calls, ['add rules', 'publish'])
})
