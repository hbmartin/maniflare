import 'web/lib/util/test-dom'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import { useSaveScroll } from 'web/hooks/use-save-scroll'

test('restores a scroll event immediately followed by navigation', (t) => {
  const scrollTo = t.mock.method(window, 'scrollTo', () => {})
  function Feed() {
    useSaveScroll('scroll-test')
    return null
  }
  const root = createRoot(document.createElement('div'))
  try {
    act(() => root.render(<Feed />))
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 345 })
    window.dispatchEvent(new Event('scroll'))
    act(() => root.render(null))

    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 })
    window.dispatchEvent(new Event('scroll'))
    act(() => root.render(<Feed />))

    assert.deepEqual(
      scrollTo.mock.calls.map((call) => call.arguments),
      [[0, 345]]
    )
  } finally {
    act(() => root.unmount())
  }
})
