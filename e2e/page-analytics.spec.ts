import { expect, test, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

// The pageview trackers never see a page with a credential in its address
// (PageAnalytics): a Mana Link, whose slug redeems it, or sign-in. Such a
// page renders only as its own document, so a beacon that an earlier page
// loaded, and that follows client-side navigations, is gone before it opens.
// Both trackers are served locally and write down the addresses they see.

const TRACKER =
  /^https:\/\/(static\.cloudflareinsights\.com\/beacon\.min\.js|analytics\.umami\.is\/script\.js)$/
const STAND_IN = `(() => {
  const record = () => {
    const seen = JSON.parse(localStorage.getItem('beacon-seen') || '[]')
    localStorage.setItem('beacon-seen', JSON.stringify([...seen, {
      address: location.pathname + location.search + location.hash,
      referrer: document.referrer,
    }]))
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
  page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('beacon-seen') || '[]') as {
        address: string
        referrer: string
      }[]
  )

// Marks the document, to tell a client-side navigation from a page load.
const mark = (page: Page) => page.evaluate(() => ((window as { marked?: true }).marked = true))
const marked = (page: Page) => page.evaluate(() => !!(window as { marked?: true }).marked)
const navigate = (page: Page, url: string) =>
  page.evaluate((url) => {
    void (
      window as { next?: { router: { push(url: string): Promise<boolean> } } }
    ).next?.router.push(url)
  }, url)

test('page trackers never see a Mana Link or sign-in', async ({ page, baseURL }) => {
  await signIn(page, 'page-analytics')
  await join(page, 'page-analytics')
  const created = await page.request.post('/api/v0/manalink', { data: { amount: 10 } })
  expect(created.ok(), await created.text()).toBe(true)
  const { slug } = (await created.json()) as { slug: string }
  const link = `/link/${slug}`

  let beacons = 0
  await page.route(TRACKER, (route) => {
    beacons++
    return route.fulfill({ contentType: 'text/javascript', body: STAND_IN })
  })

  const home = await page.goto('/')
  expect(home?.headers()['referrer-policy']).toBe('strict-origin-when-cross-origin')
  await expect.poll(() => beacons).toBe(2)
  await expect.poll(async () => (await seen(page)).map(({ address }) => address)).toContain('/')

  // A client-side navigation to the link loads it as a new document.
  await mark(page)
  const linkDocument = page.waitForResponse(
    (response) =>
      response.request().isNavigationRequest() && new URL(response.url()).pathname === link
  )
  await navigate(page, link)
  await expect(page).toHaveURL(new RegExp(`${link}$`))
  await expect(page.getByRole('heading', { name: 'Mana link' })).toBeVisible()
  expect(await marked(page)).toBe(false)
  expect((await linkDocument).headers()['referrer-policy']).toBe('strict-origin')

  // A document that opened on the link loads no beacon, even after leaving it.
  await mark(page)
  await navigate(page, '/')
  await expect(page).toHaveURL((url) => url.pathname === '/')
  expect(await marked(page)).toBe(true)
  // Back to the link reloads it too.
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`${link}$`))
  await expect(page.getByRole('heading', { name: 'Mana link' })).toBeVisible()
  expect(await marked(page)).toBe(false)

  const missingLink = await page.goto('/link/missing-test-link')
  expect(missingLink?.status()).toBe(404)
  expect(missingLink?.headers()['referrer-policy']).toBe('strict-origin')
  expect(beacons).toBe(2)

  // Keep a rejected cookie present so the SSR page runs past the Worker gate.
  await page.goto('/')
  await expect.poll(() => beacons).toBe(4)
  await mark(page)
  await page.context().clearCookies()
  await page.context().addCookies([
    {
      name: 'maniflare.session_token',
      value: 'ended.session',
      url: baseURL!,
      httpOnly: true,
    },
  ])
  const rejectedSession = page.waitForResponse((response) =>
    /^\/_next\/data\/[^/]+\/admin\/manalinks\.json$/.test(new URL(response.url()).pathname)
  )
  await navigate(page, '/admin/manalinks')
  await expect(page).toHaveURL(/\/sign-in/)
  expect(await marked(page)).toBe(false)
  expect((await rejectedSession).status()).toBe(200)

  expect(beacons).toBe(4)
  const reported = (await seen(page)).flatMap(({ address, referrer }) => [
    address,
    referrer ? new URL(referrer).pathname + new URL(referrer).search : '',
  ])
  expect(reported.filter((path) => /^\/(link\/|sign-in)/.test(path))).toEqual([])
})
