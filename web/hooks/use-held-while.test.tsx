// @vitest-environment happy-dom

import { afterEach, expect, test } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useHeldWhile } from 'web/hooks/use-held-while'

let roots: Root[] = []
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
})

function Probe(props: { value: string; hold: boolean; seen: string[] }) {
  props.seen.push(useHeldWhile(props.value, props.hold))
  return null
}

function mount(value: string, hold: boolean) {
  const seen: string[] = []
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  const render = (value: string, hold: boolean) =>
    act(() => root.render(<Probe value={value} hold={hold} seen={seen} />))
  render(value, hold)
  return { seen, render, last: () => seen[seen.length - 1] }
}

test('passes the value through while not holding, with no render showing the old one', () => {
  const probe = mount('live', false)
  const before = probe.seen.length
  probe.render('closed', false)
  expect(probe.seen.slice(before)).not.toContain('live')
  expect(probe.last()).toBe('closed')
})

test('keeps the value from when the hold began, then catches up on release', () => {
  // A resolver opens while the market is live, and the deadline passes.
  const probe = mount('live', false)
  probe.render('live', true)
  probe.render('closed', true)
  expect(probe.last()).toBe('live')

  // The resolver closes: the market's closed state shows straight away.
  const before = probe.seen.length
  probe.render('closed', false)
  expect(probe.seen.slice(before)).not.toContain('live')
  expect(probe.last()).toBe('closed')
})

test('holds the value it had when the hold began, not a later one', () => {
  const probe = mount('a', false)
  probe.render('b', false)
  probe.render('b', true)
  probe.render('c', true)
  probe.render('d', true)
  expect(probe.last()).toBe('b')
})
