// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, test } from 'vitest'

import { Modal } from 'web/components/layout/modal'
import { LoadingContent } from './loading-content'

function render(node: ReactNode) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(node))
  onTestFinished(() => {
    act(() => root.unmount())
    host.remove()
  })
  return host
}
const retry = () =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('Try again'))!
const failed = <LoadingContent floating error={new Error('offline')} retry={() => {}} />

test('a floating fallback opened from the page sits on the page itself, above its layers', () => {
  const host = render(<div className="relative z-20">{failed}</div>)
  expect(host.contains(retry())).toBe(false)
  expect(retry().closest('[role="status"]')?.parentElement).toBe(document.body)
})

test('one opened inside a dialog stays inside it, where the keyboard can reach it', () => {
  render(
    <Modal open setOpen={() => {}}>
      {failed}
    </Modal>
  )
  expect(document.querySelector('[role="dialog"]')?.contains(retry())).toBe(true)
})
