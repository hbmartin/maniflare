// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'

import { PercentInput, parsePercentText } from './percent-input'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// The percentages each edit read as, in order.
let reported: (number | undefined)[] = []
let roots: Root[] = []
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  reported = []
  document.body.replaceChildren()
})

// Keeps the text, as the resolver does for each answer.
function Harness(props: { initial?: number }) {
  const [text, setText] = useState(props.initial === undefined ? '' : `${props.initial}`)
  return (
    <PercentInput
      text={text}
      ariaLabel="Resolution percentage"
      onChange={(next) => {
        reported.push(parsePercentText(next).percent)
        setText(next)
      }}
    />
  )
}

function render(initial?: number) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  act(() => root.render(<Harness initial={initial} />))
  return host.querySelector('input')!
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

// Types the text one key at a time onto what the field shows, as a Member
// does: each keystroke is an edit of its own.
function typeKeys(input: HTMLInputElement, keys: string) {
  for (const key of keys) type(input, input.value + key)
}

const errorOf = (input: HTMLInputElement) => {
  const id = input.getAttribute('aria-describedby')
  return id ? document.getElementById(id)?.textContent : undefined
}

test('takes 0 to 100, to one decimal place', () => {
  const input = render(50)
  expect(input.value).toBe('50')
  for (const text of ['12.', '12.5', '0', '100', '']) type(input, text)
  expect(reported).toEqual([12, 12.5, 0, 100, undefined])
  expect(input.value).toBe('')
  expect(input.getAttribute('aria-invalid')).toBeNull()
})

// Typed key by key, each of these once read as another percentage: "101" as
// 10, "-1" as 1, "1e-2" as 12.
test('keeps anything else as typed, with an error, and reports no percentage', () => {
  for (const keys of ['101', '-1', '1e-2', '100.5', '12.55', '12a', '1000']) {
    const input = render()
    typeKeys(input, keys)
    expect(input.value).toBe(keys)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(errorOf(input)).toBe('From 0 to 100, to one decimal place')
    expect(reported.at(-1)).toBeUndefined()
    act(() => roots.pop()!.unmount())
    reported = []
  }
})

test('clears the error once the text reads as a percentage again', () => {
  const input = render()
  typeKeys(input, '101')
  type(input, '10')
  expect(input.getAttribute('aria-invalid')).toBeNull()
  expect(errorOf(input)).toBeUndefined()
  expect(reported.at(-1)).toBe(10)
})

test('takes a comma before the decimal, as some keyboards type it', () => {
  const input = render()
  typeKeys(input, '1,5')
  expect(input.value).toBe('1,5')
  expect(reported.at(-1)).toBe(1.5)
  type(input, '')
  typeKeys(input, '12,5')
  expect(reported.at(-1)).toBe(12.5)
  expect(input.getAttribute('aria-invalid')).toBeNull()
})

test('a lone point on the way to ".5" is no percentage yet, and no error', () => {
  const input = render()
  typeKeys(input, '.')
  expect(input.getAttribute('aria-invalid')).toBeNull()
  expect(reported).toEqual([undefined])
  typeKeys(input, '5')
  expect(reported.at(-1)).toBe(0.5)
})
