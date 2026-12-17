import { expect, test, type Browser, type BrowserContextOptions } from '@playwright/test'
import { gzipSync } from 'node:zlib'

import { HOME_CEILING_KIB, ROUTE_CEILING_KIB } from '../scripts/client-budget.mjs'
import { hydrated } from './hydration'
import { join, signIn } from './ui-members'

// What a first visit really downloads: Home and a market page, each in a
// fresh browser with nothing cached, against the ceilings that
// scripts/check-client-budget.mjs holds the build manifest to. The manifest
// sees only the first-load chunks; this sees everything the page fetches
// until it settles, chunks loaded on mount included.
//
// Scripts the page prefetches for the routes it links to are counted apart:
// Next fetches them with a <link rel="prefetch">, then runs them when the
// browser is idle, for the next page, and that page's ceiling covers them.
//
// Sizes are compressed, as a Member downloads them. Each script counts its
// transfer size when the server compressed it; when it didn't (the local
// Worker may not), it counts the file gzipped at level 9, as the manifest
// check does, so the figure doesn't depend on the server.

const DAY = 86_400_000
const KIB = 1024

// The rules carry each kind of embed a lone link makes (ADR 0008), first,
// where the clipped rules show them and they load.
const rules = (origin: string, marketUrl: string) =>
  [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    marketUrl,
    'https://example.com/noticeboard',
    `${origin}/logo.png`,
    'Resolves YES if the library’s new reading room opens to members before the deadline, as ' +
      'posted on its noticeboard. A preview evening for volunteers does not count.',
  ].join('\n')

type Script = { path: string; bytes: number }
type Scripts = { run: Script[]; prefetched: Script[] }

/**
 * The page's scripts in a fresh context, by path, with their compressed
 * sizes: those it runs, and those it only prefetched.
 */
async function coldScripts(
  browser: Browser,
  options: BrowserContextOptions,
  path: string
): Promise<Scripts> {
  const context = await browser.newContext(options)
  try {
    const page = await context.newPage()
    await page.addInitScript(() => performance.setResourceTimingBufferSize(2000))
    await page.goto(path)
    await hydrated(page)
    // Settled: no new script for a second. (The network itself may never go
    // quiet: the page keeps its live connection open.)
    const scriptCount = () =>
      page.evaluate(
        () =>
          performance
            .getEntriesByType('resource')
            .filter((entry) => new URL(entry.name).pathname.endsWith('.js')).length
      )
    let last = -1
    await expect
      .poll(
        async () => {
          const count = await scriptCount()
          const settled = count === last
          last = count
          return settled
        },
        { intervals: [1000], timeout: 30_000 }
      )
      .toBe(true)
    const { entries, prefetchLinks } = await page.evaluate(() => ({
      entries: (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        .map((entry) => ({
          url: new URL(entry.name),
          encoded: entry.encodedBodySize,
          decoded: entry.decodedBodySize,
        }))
        .filter(({ url }) => url.origin === location.origin && url.pathname.endsWith('.js'))
        .map(({ url, ...rest }) => ({ path: url.pathname, ...rest })),
      prefetchLinks: Array.from(
        document.querySelectorAll<HTMLLinkElement>('link[rel="prefetch"]')
      ).map((link) => new URL(link.href).pathname),
    }))
    const prefetched = new Set(prefetchLinks)
    const scripts = new Map<string, number>()
    for (const { path, encoded, decoded } of entries) {
      if (scripts.has(path)) continue
      const compressed = encoded > 0 && encoded < decoded
      const bytes = compressed
        ? encoded
        : gzipSync(await (await context.request.get(path)).body(), { level: 9 }).length
      scripts.set(path, bytes)
    }
    const all = [...scripts].map(([path, bytes]) => ({ path, bytes }))
    return {
      run: all.filter((s) => !prefetched.has(s.path)),
      prefetched: all.filter((s) => prefetched.has(s.path)),
    }
  } finally {
    await context.close()
  }
}

const kib = (scripts: Script[]) => scripts.reduce((sum, s) => sum + s.bytes, 0) / KIB
const largest = (scripts: Script[]) =>
  [...scripts]
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 12)
    .map((s) => `  ${(s.bytes / KIB).toFixed(1).padStart(6)} KiB  ${s.path}`)

test('a cold browser downloads no more JavaScript than the budget allows', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, 'budget')
  const { username } = await join(page, 'budget')
  const createMarket = (question: string, description: string) =>
    page.request.post('/api/v0/market', {
      data: {
        question,
        outcomeType: 'BINARY',
        initialProb: 50,
        closeTime: Date.now() + 30 * DAY,
        liquidityTier: 100,
        description,
      },
    })
  const linked = await createMarket('Will the shelves arrive this month?', 'By the delivery note.')
  expect(linked.ok(), await linked.text()).toBe(true)
  const linkedUrl = new URL((await linked.json()).url, baseURL).href
  const created = await createMarket(
    'Will the new reading room open before spring?',
    rules(new URL(baseURL!).origin, linkedUrl)
  )
  expect(created.ok(), await created.text()).toBe(true)
  const { id, url } = (await created.json()) as { id: string; url: string }
  const comment = await page.request.post('/api/v0/comment', {
    data: { contractId: id, content: 'The builders were painting the shelves last week.' },
  })
  expect(comment.ok(), await comment.text()).toBe(true)
  const marketPath = new URL(url, baseURL).pathname
  expect(marketPath).toContain(`/${username}/`)

  // Signed in, and nothing else: no cache, no service worker, no storage.
  const { cookies } = await page.context().storageState()
  const options: BrowserContextOptions = { baseURL, storageState: { cookies, origins: [] } }

  const homeLoad = await coldScripts(browser, options, '/')
  const marketLoad = await coldScripts(browser, options, marketPath)
  const home = homeLoad.run
  const market = marketLoad.run
  // What the market page runs beyond what Home ran: near enough the shared
  // code plus Home's own, so this is at most what the route adds.
  const homePaths = new Set(home.map((s) => s.path))
  const added = market.filter((s) => !homePaths.has(s.path))

  const report = [
    `Home: ${kib(home).toFixed(0)} KiB in ${home.length} scripts (ceiling ${HOME_CEILING_KIB}), and ${kib(homeLoad.prefetched).toFixed(0)} KiB prefetched for linked pages`,
    `Market page: ${kib(market).toFixed(0)} KiB, adding ${kib(added).toFixed(0)} KiB in ${added.length} scripts (ceiling ${ROUTE_CEILING_KIB}), and ${kib(marketLoad.prefetched).toFixed(0)} KiB prefetched`,
    'Largest scripts Home runs:',
    ...largest(home),
    'Largest scripts the market page adds:',
    ...largest(added),
  ].join('\n')
  test.info().annotations.push({ type: 'client budget', description: report })
  console.log(report)

  expect(home.length, 'Home loaded no scripts').toBeGreaterThan(0)
  expect(kib(home), report).toBeLessThanOrEqual(HOME_CEILING_KIB)
  expect(kib(added), report).toBeLessThanOrEqual(ROUTE_CEILING_KIB)
})
