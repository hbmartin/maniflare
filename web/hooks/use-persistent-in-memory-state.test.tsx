// @vitest-environment happy-dom

import { afterEach, test } from 'vitest'
import assert from 'node:assert/strict'
import { act, StrictMode, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'

let roots: Root[] = []
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
})

function mount(node: ReactNode) {
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  act(() => root.render(node))
  return root
}

type Setter<T> = (next: T | ((prev: T) => T)) => void

// Renders the hook, recording each render's value and its setter.
function Probe<T>(props: {
  initial: T
  storeKey: string
  renders: T[]
  setters?: Setter<T>[]
}) {
  const [value, setValue] = usePersistentInMemoryState(
    props.initial,
    props.storeKey
  )
  props.renders.push(value)
  props.setters?.push(setValue)
  return null
}

test('calls in a row build on each other', () => {
  const renders: number[] = []
  const setters: Setter<number>[] = []
  mount(
    <Probe initial={0} storeKey="chain" renders={renders} setters={setters} />
  )
  act(() => {
    setters[0]((n) => n + 1)
    setters[0]((n) => n + 1)
  })
  assert.equal(renders.at(-1), 2)
})

test('a later mount starts from the last value set, with no extra render', () => {
  const first: { n: number }[] = []
  const setters: Setter<{ n: number }>[] = []
  mount(
    <Probe
      initial={{ n: 0 }}
      storeKey="later-mount"
      renders={first}
      setters={setters}
    />
  )
  const saved = { n: 7 }
  act(() => setters[0](saved))

  const second: { n: number }[] = []
  mount(<Probe initial={{ n: 0 }} storeKey="later-mount" renders={second} />)
  assert.deepEqual(second, [saved])
  // The value itself, not a copy.
  assert.equal(second[0], saved)
})

test('a stored null is kept, not replaced by the initial value', () => {
  const setters: Setter<string | null>[] = []
  mount(
    <Probe<string | null>
      initial="initial"
      storeKey="null"
      renders={[]}
      setters={setters}
    />
  )
  act(() => setters[0](null))
  const later: (string | null)[] = []
  mount(
    <Probe<string | null> initial="initial" storeKey="null" renders={later} />
  )
  assert.deepEqual(later, [null])
})

test('a new key shows its own value in the same render', () => {
  const setters: Setter<string>[] = []
  mount(<Probe initial="" storeKey="key-b" renders={[]} setters={setters} />)
  act(() => setters[0]('b'))

  const renders: string[] = []
  const keySetters: Setter<string>[] = []
  const root = mount(
    <Probe initial="" storeKey="key-a" renders={renders} setters={keySetters} />
  )
  act(() =>
    root.render(
      <Probe
        initial=""
        storeKey="key-b"
        renders={renders}
        setters={keySetters}
      />
    )
  )
  // Never the old key's value under the new key. (React retries that render
  // at once, before committing it, so 'b' can show more than once.)
  assert.equal(renders[0], '')
  assert.ok(renders.length > 1 && renders.slice(1).every((v) => v === 'b'))
  assert.ok(
    keySetters.every((s) => s === keySetters[0]),
    'the setter keeps its identity across renders and keys'
  )
})

test('an updater runs once, even in Strict Mode', () => {
  const setters: Setter<number>[] = []
  mount(
    <StrictMode>
      <Probe initial={0} storeKey="strict" renders={[]} setters={setters} />
    </StrictMode>
  )
  let calls = 0
  act(() =>
    setters[0]((n) => {
      calls++
      return n + 1
    })
  )
  assert.equal(calls, 1)
})

test('setting the value it already has renders nothing', () => {
  const renders: string[] = []
  const setters: Setter<string>[] = []
  mount(
    <Probe initial="same" storeKey="same" renders={renders} setters={setters} />
  )
  act(() => setters[0]('same'))
  assert.equal(renders.length, 1)
})

test('a set after unmounting leaves what a newer mount saved', () => {
  const oldSetters: Setter<string>[] = []
  const oldMount = mount(
    <Probe
      initial="none"
      storeKey="unmounted"
      renders={[]}
      setters={oldSetters}
    />
  )
  const newSetters: Setter<string>[] = []
  mount(
    <Probe
      initial="none"
      storeKey="unmounted"
      renders={[]}
      setters={newSetters}
    />
  )
  act(() => newSetters[0]('three bets'))
  act(() => oldMount.unmount())
  // The old mount's request lands late.
  act(() => oldSetters[0]('two bets'))

  const later: string[] = []
  mount(<Probe initial="none" storeKey="unmounted" renders={later} />)
  assert.deepEqual(later, ['three bets'])
})

test('setting the value it already has still wins over another mount', () => {
  const a: Setter<number>[] = []
  const b: Setter<number>[] = []
  mount(<Probe initial={0} storeKey="last-set" renders={[]} setters={a} />)
  mount(<Probe initial={0} storeKey="last-set" renders={[]} setters={b} />)
  act(() => b[0](1))
  // A still has 0, and sets 0 again.
  act(() => a[0](0))

  const later: number[] = []
  mount(<Probe initial={-1} storeKey="last-set" renders={later} />)
  assert.deepEqual(later, [0])
})
