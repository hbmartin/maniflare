// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act, useState } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { test } from 'vitest'

import { SignInEmailInput } from 'web/components/auth/sign-in-email-input'
import { TextField } from 'web/components/widgets/text-field'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

type Field = (props: { value: string; onChange: (value: string) => void }) => React.ReactNode

const UsernameField: Field = (props) => <TextField label="Username" {...props} />

const formWith = (Field: Field, initial = '') =>
  function Form() {
    const [value, setValue] = useState(initial)
    const [, setTick] = useState(0)
    return (
      <form>
        <Field value={value} onChange={setValue} />
        <button type="submit" disabled={!value} />
        <button type="button" onClick={() => setTick((tick) => tick + 1)} />
      </form>
    )
  }

/** The server's page, what someone typed in it, then React taking over. */
function typeThenHydrate(Form: () => React.ReactNode, typed: string) {
  const host = document.createElement('div')
  document.body.append(host)
  host.innerHTML = renderToString(<Form />)
  const input = host.querySelector('input')!
  input.value = typed
  act(() => void hydrateRoot(host, <Form />))
  const [submit, rerender] = host.querySelectorAll('button')
  return { input, submit, rerender: () => act(() => rerender.click()) }
}

for (const [name, Field] of [
  ['TextField', UsernameField],
  ['SignInEmailInput', SignInEmailInput],
] as const) {
  test(`${name} keeps what was typed before the page hydrated`, () => {
    const { input, submit, rerender } = typeThenHydrate(formWith(Field), 'ada@example.com')
    assert.equal(submit.disabled, false)
    assert.equal(input.value, 'ada@example.com')
    rerender()
    assert.equal(input.value, 'ada@example.com')
  })
}

test('an edit made before the page hydrated replaces the value it came with', () => {
  const { input, rerender } = typeThenHydrate(formWith(UsernameField, 'ada'), 'ada_l')
  rerender()
  assert.equal(input.value, 'ada_l')
})

test('a field reports nothing when no one typed, or when it mounts later', () => {
  const changes: string[] = []
  const Quiet = () => <UsernameField value="ada" onChange={(value) => changes.push(value)} />
  typeThenHydrate(Quiet, 'ada')
  act(() => createRoot(document.createElement('div')).render(<Quiet />))
  assert.deepEqual(changes, [])
})
