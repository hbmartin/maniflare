// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, test, vi } from 'vitest'

import { safeLocalStorage } from 'web/lib/util/local'
import { WinCelebration, celebratedKey } from './win-celebration'

const fired = vi.hoisted(() => [] as unknown[])
vi.mock('@tsparticles/confetti', () => ({
  confetti: {
    create: async (_canvas: HTMLCanvasElement, options: unknown) => {
      fired.push(options)
      return async (more: unknown) => {
        fired.push(more)
        return { destroy: () => {} }
      }
    },
  },
}))
// No WebGL here: the glow keeps its still background.
vi.mock('./glow-renderer', () => ({ startGlow: () => undefined }))

let reducedMotion = false
beforeEach(() => {
  fired.length = 0
  reducedMotion = false
  safeLocalStorage?.removeItem(celebratedKey('u', 'm'))
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce') && reducedMotion,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})
afterEach(() => {
  document.body.innerHTML = ''
})

async function show() {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => root.render(<WinCelebration marketId="m" userId="u" />))
  // The confetti's chunk loads.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return root
}

const confettiCanvas = () => document.querySelectorAll('[data-testid="win-confetti"]')

test('a win throws confetti once, the first time the Member sees it', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  const root = await show()
  assert.equal(confettiCanvas().length, 1)
  // A burst from each lower corner.
  assert.equal(fired.length, 2)

  // It clears away when the confetti has fallen.
  await act(async () => vi.advanceTimersByTime(5000))
  assert.equal(confettiCanvas().length, 0)
  act(() => root.unmount())

  // Seen once: not again.
  const again = await show()
  assert.equal(confettiCanvas().length, 0)
  assert.equal(fired.length, 2)
  act(() => again.unmount())
})

test('with reduced motion there is no confetti, and no canvas at all', async () => {
  reducedMotion = true
  const root = await show()
  assert.equal(document.querySelectorAll('canvas').length, 0)
  assert.equal(fired.length, 0)
  // Nor is the win used up: it's still fresh if motion is turned on.
  assert.equal(safeLocalStorage?.getItem(celebratedKey('u', 'm')) ?? null, null)
  act(() => root.unmount())
})
