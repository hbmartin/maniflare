import { expect, test } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { createClub, growClub, target } from './markets-fixture'

test('Markets discovery and Inbox interactions', async ({ browser, baseURL }) => {
  const destination = process.env.MARKETS_RESULTS ?? 'test-results/markets-performance'
  mkdirSync(destination, { recursive: true })
  const state = await createClub(browser, baseURL!)
  growClub(40)
  const samples = []
  for (const mobile of [false, true]) {
    const context = await browser.newContext({
      baseURL,
      storageState: state,
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
      timezoneId: 'America/Los_Angeles',
      colorScheme: 'light',
    })
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: mobile ? 4 : 1 })
    await cdp.send('Performance.enable')
    const taskTime = async () =>
      (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')!
        .value
    const query = page.locator('input[inputmode=search]').first()
    const rows = page.locator('[data-market-id]')
    await page.goto('/home')
    await expect(rows).toHaveCount(40)
    // Measure once the initial work has settled, matching the idle smoke check.
    await page.waitForTimeout(1000)
    const before = await taskTime()
    await page.waitForTimeout(2000)
    const idle = 1000 * ((await taskTime()) - before)
    const assets = await page.evaluate(() => {
      const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
      const scripts = resources.filter((r) => /\.js($|\?)/.test(r.name))
      return {
        requests: resources.length,
        js: scripts.reduce((sum, r) => sum + r.decodedBodySize, 0),
      }
    })
    console.log({ mobile, idle, ...assets })
    expect(idle).toBeLessThan(300)
    for (let i = -3; i < 20; i++) {
      console.log({ mobile, i })
      const start = performance.now()
      await query.fill('lake')
      await page.waitForFunction(
        (t) => {
          const rows = document.querySelectorAll('[data-market-id]')
          return rows.length === 1 && rows[0].textContent?.includes(t)
        },
        target,
        { timeout: 8000 }
      )
      const search = performance.now() - start
      await query.fill('')
      await page.waitForFunction(() => document.querySelectorAll('[data-market-id]').length === 40)
      await query.blur()
      const filterStart = performance.now()
      await page.goto('/home?hb=1', { waitUntil: 'commit' })
      await page.waitForFunction(
        () => {
          const rows = document.querySelectorAll('[data-market-id]')
          return rows.length === 1 && rows[0].textContent?.includes('book club')
        },
        undefined,
        { timeout: 8000 }
      )
      const filter = performance.now() - filterStart
      const link = page.locator('nav a[href="/notifications"]:visible').first()
      const navStart = performance.now()
      // Use the same keyboard activation for both versions. On the original
      // mobile layout the browser scales the page wider than its viewport,
      // so Playwright cannot reliably translate the bottom bar's coordinates.
      await link.press('Enter')
      await page.waitForFunction(
        () => location.pathname === '/notifications' && !!document.querySelector('[role=tab]')
      )
      const inbox = performance.now() - navStart
      await page.goto('/home')
      await page.waitForFunction(() => document.querySelectorAll('[data-market-id]').length === 40)
      if (i >= 0) samples.push({ mobile, i, search, filter, inbox, idle, ...assets })
    }
    await context.close()
    writeFileSync(join(destination, 'interactions.json'), JSON.stringify(samples, null, 2))
  }
})
