// @vitest-environment happy-dom

import { afterEach, beforeEach, test } from 'vitest'
import assert from 'node:assert/strict'
import { act, useEffect } from 'react'
import { createRoot, hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { usePersistentLocalState } from 'web/hooks/use-persistent-local-state'
import {
  clearPersistentLocalState,
  flushPersistentLocalState,
  getPersistentLocalState,
  removePersistentLocalState,
  setPersistentLocalState,
} from 'web/lib/util/persistent-local'

let roots: Root[] = []
beforeEach(() => {
  clearPersistentLocalState()
})
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
})

type Setter<T> = (next: T | ((prev: T) => T)) => void
type Seen<T> = { value: T; ready: boolean }

function Probe<T>(props: {
  initial: T
  storeKey: string
  renders?: Seen<T>[]
  setters?: Setter<T>[]
  onMount?: (set: Setter<T>) => void
  immediate?: boolean
}) {
  const [value, setValue, ready] = usePersistentLocalState(
    props.initial,
    props.storeKey,
    { immediate: props.immediate }
  )
  props.renders?.push({ value, ready })
  props.setters?.push(setValue)
  useEffect(() => props.onMount?.(setValue), [])
  return <span>{String(value)}</span>
}

function mount(node: React.ReactNode) {
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  act(() => root.render(node))
}

function hydrate(node: React.ReactNode) {
  const container = document.createElement('div')
  container.innerHTML = renderToString(node)
  act(() => {
    roots.push(hydrateRoot(container, node))
  })
}

const stored = (key: string) => localStorage.getItem(key)

test('hydrates with the initial value, then shows the stored one with ready', () => {
  localStorage.setItem('hydrate', JSON.stringify('stored'))
  const renders: Seen<string>[] = []
  hydrate(<Probe initial="initial" storeKey="hydrate" renders={renders} />)
  assert.deepEqual(renders[0], { value: 'initial', ready: false })
  assert.deepEqual(renders.at(-1), { value: 'stored', ready: true })
  assert.ok(
    !renders.some((r) => r.ready && r.value === 'initial'),
    'ready never shows with the initial value in place of the stored one'
  )
})

test('an update made while hydrating builds on the stored value', () => {
  localStorage.setItem('hydrate-update', JSON.stringify(5))
  const renders: Seen<number>[] = []
  hydrate(
    <Probe
      initial={0}
      storeKey="hydrate-update"
      renders={renders}
      onMount={(set) => set((n) => n + 1)}
    />
  )
  assert.deepEqual(renders.at(-1), { value: 6, ready: true })
})

test('a client-side mount has the stored value and ready on its first render', () => {
  localStorage.setItem('client', JSON.stringify({ a: 1 }))
  const renders: Seen<{ a: number }>[] = []
  mount(<Probe initial={{ a: 0 }} storeKey="client" renders={renders} />)
  assert.deepEqual(renders, [{ value: { a: 1 }, ready: true }])
})

test('a stored false is kept, not replaced by the initial true', () => {
  localStorage.setItem('falsy', 'false')
  const renders: Seen<boolean>[] = []
  mount(<Probe initial={true} storeKey="falsy" renders={renders} />)
  assert.deepEqual(renders, [{ value: false, ready: true }])
})

test('writes wait, then land together', async () => {
  const setters: Setter<number>[] = []
  mount(<Probe initial={0} storeKey="later" setters={setters} />)
  act(() => {
    setters[0](1)
    setters[0]((n) => n + 1)
  })
  assert.equal(stored('later'), null, 'not written straight away')
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(stored('later'), '2')
})

test('a later mount sees a value not written yet', () => {
  const setters: Setter<string>[] = []
  mount(<Probe initial="" storeKey="unwritten" setters={setters} />)
  act(() => setters[0]('draft'))
  const renders: Seen<string>[] = []
  mount(<Probe initial="" storeKey="unwritten" renders={renders} />)
  assert.deepEqual(renders, [{ value: 'draft', ready: true }])
})

test('hiding the page writes everything', () => {
  const setters: Setter<string>[] = []
  mount(<Probe initial="" storeKey="hidden" setters={setters} />)
  act(() => setters[0]('kept'))
  Object.defineProperty(document, 'visibilityState', {
    value: 'hidden',
    configurable: true,
  })
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(stored('hidden'), '"kept"')
  Object.defineProperty(document, 'visibilityState', {
    value: 'visible',
    configurable: true,
  })
})

test('leaving the page writes everything', () => {
  const setters: Setter<string>[] = []
  mount(<Probe initial="" storeKey="leaving" setters={setters} />)
  act(() => setters[0]('kept'))
  window.dispatchEvent(new Event('pagehide'))
  assert.equal(stored('leaving'), '"kept"')
})

test('a removal is not undone by a value still to be written', async () => {
  const setters: Setter<string>[] = []
  mount(<Probe initial="" storeKey="removed" setters={setters} />)
  act(() => setters[0]('draft'))
  removePersistentLocalState('removed')
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(stored('removed'), null)
})

test('clearing drops values still to be written', () => {
  const setters: Setter<string>[] = []
  mount(<Probe initial="" storeKey="cleared" setters={setters} />)
  act(() => setters[0]('mine'))
  clearPersistentLocalState()
  flushPersistentLocalState()
  assert.equal(stored('cleared'), null)
})

test('setting undefined removes the key', () => {
  localStorage.setItem('undefined', '"was here"')
  const setters: Setter<string | undefined>[] = []
  mount(
    <Probe<string | undefined>
      initial={undefined}
      storeKey="undefined"
      setters={setters}
    />
  )
  act(() => setters[0](undefined))
  flushPersistentLocalState()
  assert.equal(stored('undefined'), null)
})

test("a value that can't be saved doesn't keep others from saving", () => {
  const setters: Setter<string>[] = []
  mount(<Probe initial="" storeKey="too-big" setters={setters} />)
  mount(<Probe initial="" storeKey="fine" setters={setters} />)
  act(() => {
    setters[0]('x')
    setters[1]('y')
  })
  const setItem = Storage.prototype.setItem
  Storage.prototype.setItem = function (key: string, value: string) {
    if (key === 'too-big') throw new Error('QuotaExceededError')
    return setItem.call(this, key, value)
  }
  const warn = console.warn
  console.warn = () => {}
  try {
    flushPersistentLocalState()
  } finally {
    Storage.prototype.setItem = setItem
    console.warn = warn
  }
  assert.equal(stored('fine'), '"y"')
})

test('a no-op updater preserves a value written by another mount', () => {
  const mine: Setter<number>[] = []
  const other: Setter<number>[] = []
  mount(<Probe initial={100} storeKey="cursor" setters={mine} />)
  mount(<Probe initial={100} storeKey="cursor" setters={other} />)
  act(() => other[0](200))
  act(() => mine[0]((prev) => Math.max(prev, 100)))
  assert.equal(getPersistentLocalState('cursor'), 200)
})

test('the later immediate preference wins without waiting for unrelated writes', () => {
  const first: Setter<boolean>[] = []
  const second: Setter<boolean>[] = []
  mount(
    <Probe initial={false} storeKey="preference" setters={first} immediate />
  )
  mount(
    <Probe initial={false} storeKey="preference" setters={second} immediate />
  )
  setPersistentLocalState('unrelated', 1)

  act(() => first[0](true))
  assert.equal(stored('preference'), 'true')
  act(() => second[0](false))
  assert.equal(stored('preference'), 'false')
  assert.equal(stored('unrelated'), null)

  flushPersistentLocalState()
  assert.equal(stored('preference'), 'false')
  assert.equal(stored('unrelated'), '1')
})

test("setting the value it already has wins over another tab's", () => {
  const setters: Setter<boolean>[] = []
  mount(<Probe initial={false} storeKey="limit-orders" setters={setters} />)
  // The other tab switched to limit orders.
  localStorage.setItem('limit-orders', 'true')
  act(() => setters[0](false))
  flushPersistentLocalState()
  assert.equal(stored('limit-orders'), 'false')
})
