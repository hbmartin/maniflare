import type { Page } from '@playwright/test'

/**
 * Waits for React to hydrate the page: it marks the elements it has
 * hydrated. Until then, what only the page's script does (a note shown
 * after hydration, a click that saves something first) can't have happened.
 */
export const hydrated = (page: Page) =>
  page.waitForFunction(() =>
    Object.keys(document.getElementById('main-content') ?? {}).some((key) =>
      key.startsWith('__reactFiber')
    )
  )
