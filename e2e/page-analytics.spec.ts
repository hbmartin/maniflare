import { expect, test, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

// The pageview trackers never see a page with a credential in its address
// (PageAnalytics): a Mana Link, whose slug redeems it, or sign-in. Such a
// page renders only as its own document, so a beacon that an earlier page
// loaded, and that follows client-side navigations, is gone before it opens.
// The e2e server turns Web Analytics on; this beacon is a stand-in that
// writes down every address it would report.

const BEACON = 'https://static.cloudflareinsights.com/beacon.min.js'
const STAND_IN = `(() => {
  const record = () => {
    const seen = JSON.parse(localStorage.getItem('beacon-seen') || '[]')
    localStorage.setItem('beacon-seen', JSON.stringify([...seen, location.pathname + location.search]))
  }
  record()
  for (const method of ['pushState', 'replaceState']) {
    const original = history[method]
    history[method] = function (...args) {
      const result = original.apply(this, args)
      record()
      return result
    }
  }
  addEventListener('popstate', record)
})()`

const seen = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('beacon-seen') || '[]') as string[])

// Marks the document, to tell a client-side navigation from a page load.
const mark = (page: Page) => page.evaluate(() => ((window as { marked?: true }).marked = true))
const marked = (page: Page) => page.evaluate(() => !!(window as { marked?: true }).marked)
const navigate = (page: Page, url: string) =>
  page.evaluate((url) => {
    void (
      window as { next?: { router: { push(url: string): Promise<boolean> } } }
    ).next?.router.push(url)
  }, url)

test('the beacon never sees a Mana Link or sign-in', async ({ page }) => {
  await signIn(page, 'page-analytics')
  await join(page, 'page-analytics')
  const created = await page.request.post('/api/v0/manalink', { data: { amount: 10 } })
  expect(created.ok(), await created.text()).toBe(true)
  const { slug } = (await created.json()) as { slug: string }
  const link = `/link/${slug}`

  let beacons = 0
  await page.route(BEACON, (route) => {
    beacons++
    return route.fulfill({ contentType: 'text/javascript', body: STAND_IN })
  })

  await page.goto('/home')
  await expect.poll(() => beacons).toBe(1)
  await expect.poll(() => seen(page)).toContain('/home')

  // A client-side navigation to the link loads it as a new document.
  await mark(page)
  await navigate(page, link)
  await expect(page).toHaveURL(new RegExp(`${link}$`))
  await expect(page.getByRole('heading', { name: 'Mana link' })).toBeVisible()
  expect(await marked(page)).toBe(false)
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'strict-origin')

  // A document that opened on the link loads no beacon, even after leaving it.
  await mark(page)
  await navigate(page, '/home')
  await expect(page).toHaveURL(/\/home$/)
  expect(await marked(page)).toBe(true)
  // Back to the link reloads it too.
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${link}$`))
  await expect(page.getByRole('heading', { name: 'Mana link' })).toBeVisible()
  expect(await marked(page)).toBe(false)

  // An ended session's client-side navigation opens sign-in as a new document.
  await page.goto('/home')
  await expect.poll(() => beacons).toBe(2)
  await mark(page)
  await page.context().clearCookies()
  await navigate(page, '/links')
  await expect(page).toHaveURL(/\/sign-in/)
  expect(await marked(page)).toBe(false)

  expect(beacons).toBe(2)
  const addresses = await seen(page)
  expect(addresses.filter((address) => address.startsWith('/link/'))).toEqual([])
  expect(addresses.filter((address) => address.startsWith('/sign-in'))).toEqual([])
})
