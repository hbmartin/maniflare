import { afterEach, vi } from 'vitest'

// The web tests' setup (vitest.config.mts): the DOM is happy-dom's.

// Tells React this is a test, so act() waits for renders and effects.
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true

// A test that fakes timers leaves the next one real ones.
afterEach(() => {
  vi.useRealTimers()
})
