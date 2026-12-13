import { afterEach, vi } from 'vitest'

// Tells React this is a browser test, so act() waits for renders and effects.
if (typeof document !== 'undefined') {
  const reactTestGlobal = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  reactTestGlobal.IS_REACT_ACT_ENVIRONMENT = true
}

// A test that fakes timers leaves the next one real ones.
afterEach(() => {
  vi.useRealTimers()
})
