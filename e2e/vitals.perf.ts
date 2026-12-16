import { test } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { createClub, growClub, target } from './markets-fixture'

// Web vitals of Home and a market page on an emulated mid-range phone, the
// way Lighthouse's mobile run throttles: 4x slower CPU and slow 4G (150 ms
// round trips, 1.6 Mbit/s down). A pull request records these, before and
// after, beside the budgets in dev-docs/ui-style-guide.md ("Speed").
// Use a dedicated checkout: like smoke, this starts a fresh local Worker.
const destination = process.env.VITALS_RESULTS ?? 'test-results/vitals'
const trials = Number(process.env.VITALS_TRIALS ?? 5)

type Sample = { ttfb: number; fcp: number; lcp: number; cls: number; tbt: number; js: number }

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

test('Home and a market page on a throttled phone', async ({ browser, baseURL }) => {
  mkdirSync(destination, { recursive: true })
  const state = await createClub(browser, baseURL!)
  growClub(40)

  const lookup = await browser.newContext({ baseURL, storageState: state })
  const search = await lookup.request.get('/api/search-markets-full', { params: { term: target } })
  const [market] = (await search.json()) as { slug: string; creatorUsername: string }[]
  await lookup.close()
  const pages = { home: '/home', market: `/${market.creatorUsername}/${market.slug}` }

  const results: Record<string, Record<keyof Sample, number>> = {}
  for (const [name, path] of Object.entries(pages)) {
    const samples: Sample[] = []
    // One warm-up visit, not counted.
    for (let trial = -1; trial < trials; trial++) {
      const context = await browser.newContext({
        baseURL,
        storageState: state,
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        timezoneId: 'America/Los_Angeles',
        colorScheme: 'light',
      })
      const page = await context.newPage()
      const cdp = await context.newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      await cdp.send('Network.enable')
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 150,
        downloadThroughput: (1.6 * 1024 * 1024) / 8,
        uploadThroughput: (750 * 1024) / 8,
      })
      await page.addInitScript(() => {
        const w = window as Window & { vitals?: { lcp: number; cls: number; tbt: number } }
        const vitals = { lcp: 0, cls: 0, tbt: 0 }
        w.vitals = vitals
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) vitals.lcp = entry.startTime
        }).observe({ type: 'largest-contentful-paint', buffered: true })
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & {
            hadRecentInput: boolean
            value: number
          })[])
            if (!entry.hadRecentInput) vitals.cls += entry.value
        }).observe({ type: 'layout-shift', buffered: true })
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) vitals.tbt += Math.max(0, entry.duration - 50)
        }).observe({ type: 'longtask', buffered: true })
      })
      await page.goto(path, { waitUntil: 'load', timeout: 120000 })
      // Let late requests and hydration finish.
      await page.waitForTimeout(3000)
      const sample = await page.evaluate(() => {
        const { vitals } = window as unknown as {
          vitals: { lcp: number; cls: number; tbt: number }
        }
        const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
        const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0
        const js = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
          .filter((r) => /\.js($|\?)/.test(r.name))
          .reduce((sum, r) => sum + r.encodedBodySize, 0)
        return { ttfb: nav.responseStart, fcp, ...vitals, js }
      })
      if (trial >= 0) samples.push(sample)
      await context.close()
    }
    results[name] = Object.fromEntries(
      (Object.keys(samples[0]) as (keyof Sample)[]).map((key) => [
        key,
        Math.round(median(samples.map((s) => s[key])) * 1000) / 1000,
      ])
    ) as Record<keyof Sample, number>
  }

  writeFileSync(
    join(destination, 'summary.json'),
    JSON.stringify({ revision: process.env.VITALS_REVISION, trials, results }, null, 2)
  )
  console.log(JSON.stringify(results, null, 2))
})
