// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, test, vi } from 'vitest'

import { placeIndicator, useSlidingIndicator } from './sliding-indicator'

// Each tab's box, as the browser would lay them out.
const boxes: Record<string, { x: number; width: number }> = {
  a: { x: 0, width: 40 },
  b: { x: 56, width: 80 },
  c: { x: 152, width: 60 },
}
// The indicator's transform each time it's laid out: where a slide starts.
let starts: string[] = []
// A browser's observer reports each element's size once it's laid out.
let observedItems: Element[] = []
class ReportingResizeObserver {
  constructor(private callback: () => void) {}
  observe(item: Element) {
    observedItems.push(item)
    queueMicrotask(() => this.callback())
  }
  unobserve(item: Element) {
    observedItems = observedItems.filter((observed) => observed !== item)
  }
  disconnect() {
    observedItems = []
  }
}

beforeEach(() => {
  starts = []
  observedItems = []
  vi.stubGlobal('ResizeObserver', ReportingResizeObserver)
  const box = (el: HTMLElement) => boxes[el.dataset.tab ?? ''] ?? { x: 0, width: 0 }
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    return box(this).x
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (
    this: HTMLElement
  ) {
    if (!this.dataset.tab) starts.push(this.style.transform)
    return box(this).width
  })
})

const SELECTED = '[aria-selected="true"]'

function Tabs(props: { chosen: string; tabs?: string[] }) {
  const indicator = useRef<HTMLSpanElement>(null)
  useSlidingIndicator(indicator, SELECTED, props.chosen)
  return (
    <div data-testid="list">
      {(props.tabs ?? ['a', 'b']).map((tab) => (
        <button key={tab} role="tab" data-tab={tab} aria-selected={tab === props.chosen}>
          {tab}
        </button>
      ))}
      <span ref={indicator} className="motion-indicator" />
    </div>
  )
}

test('the underline goes under the chosen tab, then slides between tabs', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<Tabs chosen="a" />))
    const list = container.firstElementChild as HTMLElement
    const indicator = container.querySelector<HTMLElement>('.motion-indicator')!
    // Placed once the list is laid out; from now on it, not the tab, shows
    // the choice.
    assert.equal(list.hasAttribute('data-indicator'), true)
    assert.equal(indicator.style.transform, 'translate(0px, 0px)')
    assert.equal(indicator.style.width, '40px')

    await act(async () => root.render(<Tabs chosen="b" />))
    // It starts where it was, at the old size, and runs to the new tab.
    assert.equal(starts.at(-1), 'translate(0px, 0px) scale(0.5, 1)')
    assert.equal(indicator.style.width, '80px')
    assert.equal(indicator.style.transform, 'translate(56px, 0px)')
    assert.equal(indicator.style.transition, '')
  } finally {
    act(() => root.unmount())
  }
})

test('a slide starts from the old box, scaled to the new size', () => {
  const list = document.createElement('div')
  list.innerHTML =
    '<button data-tab="a" aria-selected="false"></button><button data-tab="b" aria-selected="true"></button><span></span>'
  const indicator = list.querySelector('span')!
  indicator.dataset.box = JSON.stringify({ x: 0, y: 0, width: 40, height: 0 })
  placeIndicator(indicator, SELECTED, { slide: true, cover: false })
  assert.deepEqual(starts, ['translate(0px, 0px) scale(0.5, 1)'])
  assert.equal(indicator.style.transform, 'translate(56px, 0px)')

  // Nothing chosen: the items show their own selection again.
  list.querySelector('[data-tab="b"]')!.setAttribute('aria-selected', 'false')
  list.setAttribute('data-indicator', '')
  placeIndicator(indicator, SELECTED, { slide: true, cover: false })
  assert.equal(list.hasAttribute('data-indicator'), false)
})

test('a tab added after the list was laid out is observed, and the indicator follows it', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<Tabs chosen="c" />))
    const list = container.firstElementChild as HTMLElement
    const indicator = container.querySelector<HTMLElement>('.motion-indicator')!
    // Nothing chosen is there yet: the tabs show their own selection.
    assert.equal(list.hasAttribute('data-indicator'), false)

    await act(async () => root.render(<Tabs chosen="c" tabs={['a', 'b', 'c']} />))
    const c = container.querySelector('[data-tab="c"]')!
    assert.ok(observedItems.includes(c))
    assert.equal(list.hasAttribute('data-indicator'), true)
    assert.equal(indicator.style.width, '60px')
    assert.equal(indicator.style.transform, 'translate(152px, 0px)')

    await act(async () => root.render(<Tabs chosen="a" tabs={['a']} />))
    assert.ok(!observedItems.includes(c))
  } finally {
    act(() => root.unmount())
  }
})
