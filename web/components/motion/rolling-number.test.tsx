// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'vitest'

import { ChanceRoll } from './chance-roll'
import { RollingNumber } from './rolling-number'

const digits = (element: Element) =>
  [...element.querySelectorAll<HTMLElement>('.motion-digit')].map((d) =>
    d.style.getPropertyValue('--d')
  )

test('the text stays the figure, read as one word; a copy rolls over it', () => {
  const html = renderToStaticMarkup(<RollingNumber text="Ṁ1,040" />)
  // The page's text, and what's read aloud, is the figure alone.
  assert.equal(html.replace(/<[^>]+>/g, ''), 'Ṁ1,040')
  assert.match(
    html,
    /^<span class="motion-number">Ṁ1,040<span aria-hidden="true" class="motion-roll">/
  )
  // Each digit is a rolling column; the rest is drawn as it is.
  assert.equal(html.match(/class="motion-digit"/g)?.length, 4)
  assert.match(
    html,
    /<span data-c="Ṁ"><\/span><span data-c="1" class="motion-digit" style="--d:1"><\/span><span data-c=","><\/span>/
  )
})

test('the units keep their column when the figure gains a digit', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(async () => root.render(<RollingNumber text="Ṁ999" />))
    const units = container.querySelectorAll('.motion-digit')[2]
    await act(async () => root.render(<RollingNumber text="Ṁ1,000" />))
    const after = container.querySelectorAll('.motion-digit')
    // The same element rolls from 9 to 0, so its transition runs.
    assert.equal(after[3], units)
    assert.deepEqual(digits(container), ['1', '0', '0', '0'])
    assert.equal(container.textContent, 'Ṁ1,000')
  } finally {
    act(() => root.unmount())
  }
})

test('the Chance flashes for its move, up or down, and not as it first shows', async () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  const flash = () => container.querySelector<HTMLElement>('.motion-flash')
  try {
    await act(async () => root.render(<ChanceRoll prob={0.62} />))
    assert.equal(flash(), null)
    assert.equal(container.textContent, '62%')

    // A move within the same whole percent doesn't show.
    await act(async () => root.render(<ChanceRoll prob={0.6249} />))
    assert.equal(flash(), null)

    await act(async () => root.render(<ChanceRoll prob={0.66} />))
    const up = flash()
    assert.equal(up?.dataset.move, 'up')
    assert.equal(container.textContent, '66%')

    await act(async () => root.render(<ChanceRoll prob={0.58} />))
    assert.equal(flash()?.dataset.move, 'down')
    // A new element, so the flash plays again.
    assert.notEqual(flash(), up)
    assert.deepEqual(digits(container), ['5', '8'])
  } finally {
    act(() => root.unmount())
  }
})
