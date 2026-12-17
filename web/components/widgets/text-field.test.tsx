// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { test } from 'vitest'

import { emailError, TextField } from './text-field'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function EmailForm(props: { initial?: string; success?: boolean }) {
  const [email, setEmail] = useState(props.initial ?? '')
  const [submitted, setSubmitted] = useState(false)
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        setSubmitted(true)
      }}
    >
      <TextField
        label="Email"
        type="email"
        value={email}
        onChange={setEmail}
        helper="They get an invitation by email."
        error={emailError(email)}
        submitted={submitted}
        success={props.success}
        action={{ label: 'Send' }}
      />
      <button type="button" onClick={() => setEmail('')}>
        Clear
      </button>
    </form>
  )
}

function render(element: React.ReactElement) {
  const host = document.createElement('div')
  document.body.append(host)
  act(() => createRoot(host).render(element))
  return host
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('the label names the field, with an envelope for email and a Send button attached', () => {
  const host = render(<EmailForm />)
  const input = host.querySelector('input')!
  const label = host.querySelector('label')!
  assert.equal(label.textContent, 'Email')
  assert.equal(label.htmlFor, input.id)
  assert.ok(host.querySelector('svg[aria-hidden="true"]'), 'the envelope')
  const send = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Send')!
  assert.equal(send.type, 'submit')
  assert.equal(
    host.querySelector(`#${CSS.escape(input.getAttribute('aria-describedby')!)}`)?.textContent,
    'They get an invitation by email.'
  )
})

test('an error waits for a blur or a submit, and an emptied field starts over', () => {
  const host = render(<EmailForm />)
  const input = host.querySelector('input')!
  const helper = () => host.querySelector('p')?.textContent
  type(input, 'ada@')
  assert.equal(helper(), 'They get an invitation by email.', 'no error while typing')
  assert.equal(input.getAttribute('aria-invalid'), null)

  act(() => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
  assert.match(helper()!, /doesn’t look like an email address/)
  assert.equal(input.getAttribute('aria-invalid'), 'true')
  assert.equal(host.querySelector('p')?.getAttribute('role'), 'alert')

  type(input, 'ada@example.com')
  assert.equal(helper(), 'They get an invitation by email.')

  const clear = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Clear')!
  act(() => clear.click())
  type(input, 'b')
  assert.equal(helper(), 'They get an invitation by email.', 'a fresh start after emptying')

  const form = host.querySelector('form')!
  act(() => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  assert.match(helper()!, /doesn’t look like an email address/)
})

test('a sent value shows a check, and its line is announced', () => {
  const host = render(<EmailForm initial="ada@example.com" success />)
  assert.ok(host.querySelector('[aria-label="Done"]'))
  assert.ok(host.querySelector('p[role="status"]'))
})

test('emailError accepts an address and explains anything else', () => {
  assert.equal(emailError(' ada@example.com '), undefined)
  assert.equal(emailError(''), 'Enter an email address.')
  assert.ok(emailError('ada@example'))
  assert.ok(emailError('ada example.com'))
})
