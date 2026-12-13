// @vitest-environment happy-dom

import { afterEach, test, vi } from 'vitest'
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { AppErrorBoundary } from 'web/components/app-error-boundary'

let broken = true
function Page() {
  if (broken) throw new Error('render failed')
  return <p>The page</p>
}

let root: Root | undefined
let host: HTMLElement
const render = (resetKey: string) =>
  act(() =>
    root!.render(
      <AppErrorBoundary resetKey={resetKey}>
        <Page />
      </AppErrorBoundary>
    )
  )

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  host?.remove()
})

test('shows a way on when a page throws, and recovers', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)

  broken = true
  render('/a')
  assert.match(host.textContent ?? '', /Something went wrong/)
  assert.equal(host.querySelector('a')?.getAttribute('href'), '/home')

  // Try again renders the page again.
  broken = false
  const retry = [...host.querySelectorAll('button')].find(
    (b) => b.textContent === 'Try again'
  )
  act(() => retry!.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  assert.equal(host.textContent, 'The page')

  // A new route clears the error without Try again.
  broken = true
  render('/b')
  assert.match(host.textContent ?? '', /Something went wrong/)
  broken = false
  render('/c')
  assert.equal(host.textContent, 'The page')
})
