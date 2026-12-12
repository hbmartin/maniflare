import { expect, type Page } from '@playwright/test'

// A page left alone should leave the main thread idle. /create once
// re-rendered without end from the moment it loaded (see "React rules" in
// AGENTS.md): about 1.9 s of every 2 s went to scripting, and nothing failed.

/** Fails if `page`, left alone, keeps its main thread busy. */
export async function expectMainThreadIdle(page: Page, label: string) {
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Performance.enable')
    const taskSeconds = async () => {
      const { metrics } = await cdp.send('Performance.getMetrics')
      const value = metrics.find((m) => m.name === 'TaskDuration')?.value
      if (value === undefined || !Number.isFinite(value)) {
        throw new Error('Chromium did not report a finite TaskDuration')
      }
      return value
    }
    // Allow any remaining startup work (requests, fonts) to finish.
    await page.waitForTimeout(1000)
    const before = await taskSeconds()
    await page.waitForTimeout(2000)
    const busy = (await taskSeconds()) - before
    expect(
      busy,
      `${label}: main thread busy ${busy.toFixed(3)} s of 2 s`
    ).toBeLessThan(0.3)
  } finally {
    await cdp.detach()
  }
}
