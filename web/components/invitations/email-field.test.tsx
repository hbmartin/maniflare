// @vitest-environment happy-dom

import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

import { EmailField, emailProblem } from './email-field'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function Form(props: { submitted?: boolean; success?: string }) {
  const [value, setValue] = useState('')
  return (
    <EmailField
      label="Email"
      value={value}
      onChange={setValue}
      error={emailProblem(value)}
      submitted={!!props.submitted}
      success={props.success}
      helper="They start with Ṁ1,000."
    />
  )
}

function mount(element: React.ReactElement) {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  act(() => root.render(element))
  const input = container.querySelector('input')!
  const line = () => container.querySelector('[role="status"]')!.textContent
  const type = (text: string) =>
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  return { container, input, line, type, root }
}

test('an email address needs an @ and a domain', () => {
  expect(emailProblem('')).toBe('Enter an email address.')
  expect(emailProblem('ann')).toMatch(/like name@example.com/)
  expect(emailProblem('ann@example')).toMatch(/like name@example.com/)
  expect(emailProblem(' ann@example.com ')).toBeUndefined()
})

test('the field is labelled, and says nothing wrong while the Member types', () => {
  const { container, input, line, type } = mount(<Form />)
  const label = container.querySelector('label')!
  expect(label.textContent).toBe('Email')
  expect(label.htmlFor).toBe(input.id)
  expect(input.type).toBe('email')
  expect(line()).toBe('They start with Ṁ1,000.')
  type('ann')
  expect(line()).toBe('They start with Ṁ1,000.')
  expect(input.getAttribute('aria-invalid')).toBeNull()
  expect(input.getAttribute('aria-describedby')).toBe(input.id + '-line')
})

test('a filled-in field shows its error once the Member leaves it', () => {
  const { input, line, type } = mount(<Form />)
  // Leaving it empty says nothing.
  // React hears a blur as focusout.
  act(() => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
  expect(line()).toBe('They start with Ṁ1,000.')
  type('ann')
  act(() => input.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
  expect(line()).toMatch(/like name@example.com/)
  expect(input.getAttribute('aria-invalid')).toBe('true')
  type('ann@example.com')
  expect(line()).toBe('They start with Ṁ1,000.')
})

test('submitting shows the error at once, even for an empty field', () => {
  const { line } = mount(<Form submitted />)
  expect(line()).toBe('Enter an email address.')
})

test('a success shows with its check', () => {
  const { container, line } = mount(<Form success="Invitation emailed to ann@example.com." />)
  expect(line()).toBe('Invitation emailed to ann@example.com.')
  expect(container.querySelectorAll('svg')).toHaveLength(2)
})
