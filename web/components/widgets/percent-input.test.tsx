// @vitest-environment happy-dom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test } from 'vitest'

import { PercentInput } from './percent-input'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

// The values the input reported, in order.
let reported: (number | undefined)[] = []
let roots: Root[] = []
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  reported = []
  document.body.replaceChildren()
})

function Harness(props: { initial?: number }) {
  const [percent, setPercent] = useState(props.initial)
  return (
    <PercentInput
      percent={percent}
      ariaLabel="Resolution percentage"
      onChange={(p) => {
        reported.push(p)
        setPercent(p)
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

test('takes 0 to 100, to one decimal place', () => {
  const input = render(50)
  expect(input.value).toBe('50')
  for (const text of ['12.', '12.5', '0', '100', '']) type(input, text)
  expect(reported).toEqual([12, 12.5, 0, 100, undefined])
  expect(input.value).toBe('')
})

test('refuses anything else, rather than reading another number from it', () => {
  const input = render(12.5)
  for (const text of ['1e-2', '-1', '101', '100.5', '12.55', '12a', '1,5', '1000']) {
    type(input, text)
    expect(input.value).toBe('12.5')
  }
  expect(reported).toEqual([])
})
