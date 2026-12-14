import { expect, test, type Page } from '@playwright/test'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { cpus, platform, release } from 'node:os'
import { join } from 'node:path'

import { createClub, growClub, target } from './markets-fixture'

// Run with pnpm exec playwright test --config e2e/markets-performance.config.ts
// Use a dedicated checkout. Like smoke, this starts a fresh, isolated local Worker.
const destination = process.env.MARKETS_RESULTS ?? 'test-results/markets-performance'
const trials = Number(process.env.MARKETS_TRIALS ?? 20)
const round = (n: number) => Math.round(n * 10) / 10
const devices = [
  { name: 'desktop', width: 1440, height: 900, rate: 1 },
  { name: 'mobile', width: 390, height: 844, rate: 4 },
]

async function listReady(page: Page) {
  await page.waitForFunction(
    (title) => {
      const row = Array.from(document.querySelectorAll('[data-market-id]')).find((el) =>
        el.textContent?.includes(title)
      )
      return (
        location.pathname === '/home' &&
        row &&
        row.getBoundingClientRect().height > 0 &&
        row.textContent?.includes('%') &&
        (row.matches('a') || row.querySelector('a')) &&
        !!document.querySelector('input[inputmode=search]')
      )
    },
    target,
    { timeout: 12000 }
  )
}

async function journey(page: Page) {
  let requests = 0
  const count = () => {
    requests++
  }
  page.on('request', count)
  const start = performance.now()
  await page.goto('/home', { waitUntil: 'commit' })
  await listReady(page)
  const list = performance.now()
  page.off('request', count)
  const assets = await page.evaluate(() => {
    const js = performance
      .getEntriesByType('resource')
      .filter((r) => /\.js($|\?)/.test(r.name)) as PerformanceResourceTiming[]
    return {
      js: js.reduce((sum, r) => sum + r.decodedBodySize, 0),
      cls: (window as Window & { layoutShift?: number }).layoutShift ?? 0,
    }
  })
  await page.getByText(target, { exact: true }).first().click({ timeout: 10000 })
  await page.waitForFunction(
    (title) =>
      location.pathname !== '/home' &&
      document.body.innerText.includes(title) &&
      /\d+%/.test(document.body.innerText) &&
      Array.from(document.querySelectorAll('button')).some(
        (b) =>
          /^bet yes$/i.test(b.innerText.trim()) &&
          !b.disabled &&
          b.getBoundingClientRect().height > 0
      ),
    target,
    { timeout: 10000 }
  )
  const detail = performance.now()
  await page.goBack({ waitUntil: 'commit' })
  await listReady(page)
  return {
    list: round(list - start),
    detail: round(detail - list),
    journey: round(detail - start),
    back: round(performance.now() - detail),
    requests,
    ...assets,
  }
}

test('Markets to usable market detail', async ({ browser, baseURL }) => {
  mkdirSync(destination, { recursive: true })
  const log = join(destination, 'samples.jsonl')
  writeFileSync(log, '')
  const meta = {
    revision: process.env.MARKETS_REVISION,
    at: new Date().toISOString(),
    browser: browser.version(),
    host: [platform(), release(), cpus()[0].model],
    node: process.version,
    devices,
    trials,
    target,
    network: 'loopback',
  }
  writeFileSync(join(destination, 'environment.json'), JSON.stringify(meta, null, 2))
  const state = await createClub(browser, baseURL!)
  for (const size of [5, 40, 200]) {
    growClub(size)
    for (const device of devices) {
      const { name, width, height, rate } = device
      const mobile = name === 'mobile'
      const results: Record<string, number[]> = {}
      for (let trial = trials === 1 ? 0 : -3; trial < trials; trial++) {
        const context = await browser.newContext({
          baseURL,
          storageState: state,
          viewport: { width, height },
          isMobile: mobile,
          hasTouch: mobile,
          timezoneId: 'America/Los_Angeles',
          colorScheme: 'light',
        })
        const page = await context.newPage()
        const cdp = await context.newCDPSession(page)
        await cdp.send('Emulation.setCPUThrottlingRate', { rate })
        await page.addInitScript(() => {
          const w = window as Window & { layoutShift?: number }
          w.layoutShift = 0
          new PerformanceObserver((list) => {
            for (const entry of list.getEntries() as (PerformanceEntry & {
              hadRecentInput: boolean
              value: number
            })[]) {
              if (!entry.hadRecentInput) w.layoutShift = (w.layoutShift ?? 0) + entry.value
            }
          }).observe({ type: 'layout-shift', buffered: true })
        })
        const trace = size === 40 && trial === -3
        if (trace)
          await browser.startTracing(page, {
            path: join(destination, name + '-trace.json'),
            categories: ['devtools.timeline', 'blink.user_timing', 'loading'],
          })
        try {
          for (const cache of ['cold', 'warm']) {
            const timing = await journey(page)
            if (trial >= 0) {
              appendFileSync(
                log,
                JSON.stringify({ size, device: name, cache, trial, ...timing }) + '\n'
              )
              for (const [key, value] of Object.entries(timing))
                (results[cache + '-' + key] ??= []).push(value)
            }
          }
          if (trial === 0) {
            await expect(page.locator('[data-market-id]').first()).toBeVisible()
            expect(await page.locator('[data-market-id]').count()).toBeGreaterThanOrEqual(
              Math.min(size, 40)
            )
          }
        } catch (error) {
          console.error(
            size,
            name,
            trial,
            page.url(),
            (await page.locator('body').innerText()).slice(0, 680)
          )
          throw error
        } finally {
          if (trace) await browser.stopTracing()
          await context.close()
        }
      }
      const summary = Object.fromEntries(
        Object.entries(results).map(([key, values]) => {
          const sorted = [...values].sort((a, b) => a - b)
          const mid = Math.floor(sorted.length / 2)
          const median = (sorted[mid] + sorted[Math.ceil(sorted.length / 2) - 1]) / 2
          return [
            key,
            [
              median,
              sorted[Math.ceil(sorted.length * 0.75) - 1],
              sorted[Math.ceil(sorted.length * 0.95) - 1],
            ],
          ]
        })
      )
      writeFileSync(
        join(destination, name + '-' + size + '.json'),
        JSON.stringify(summary, null, 2)
      )
      console.log(size, name, JSON.stringify(summary))
    }
  }
})
