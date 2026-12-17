import { expect, test, type Browser, type Page } from '@playwright/test'

import { codesSentTo, nextCode } from './codes'
import { hydrated } from './hydration'
import { withoutWebGL } from './webgl'

// Stage 5 of the UI review, welcome (decision Q29): a new Member picks a
// username, then reads one welcome page, once. It says what their
// Invitation gave them, what a chance means on the busiest open market, and
// offers a first bet there. Skip goes on without it.

const DAY = 86_400_000
const INVITER = 'ui-welcome-inviter@e2e.test'
const NEWCOMER = 'ui-welcome-newcomer@e2e.test'
const SKIPPER = 'ui-welcome-skipper@e2e.test'
const EARLY = 'ui-welcome-early@e2e.test'
// Each visitor has a sign-in rate limit of its own (e2e/ui-members.ts).
const ADDRESSES = {
  [INVITER]: '10.0.11.1',
  [NEWCOMER]: '10.0.11.2',
  [SKIPPER]: '10.0.11.3',
  [EARLY]: '10.0.11.4',
}

// The pageview trackers, served locally (e2e/page-analytics.spec.ts): the
// welcome page's `next` can carry a Mana Link, so neither may load on it.
const TRACKER =
  /^https:\/\/(static\.cloudflareinsights\.com\/beacon\.min\.js|analytics\.umami\.is\/script\.js)$/

type Email = keyof typeof ADDRESSES

async function visitor(browser: Browser, baseURL: string | undefined, email: Email) {
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: { 'cf-connecting-ip': ADDRESSES[email] },
  })
  const page = await context.newPage()
  // Headless Chromium draws the sign-in page's animated background in software.
  await withoutWebGL(page)
  return page
}

/** Signs in with a code, through the API. */
async function signIn(page: Page, email: Email) {
  const seen = codesSentTo(email)
  const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
    data: { email, type: 'sign-in' },
  })
  expect(sent.status()).toBe(200)
  const signedIn = await page.request.post('/api/auth/sign-in/email-otp', {
    data: { email, otp: await nextCode(email, seen) },
  })
  expect(signedIn.status()).toBe(200)
}

/** The Member signed in on `page`, or null for an invitee without a username. */
async function me(page: Page) {
  const response = await page.request.get('/api/v0/me')
  return response.ok()
    ? ((await response.json()) as { balance: number; shouldShowWelcome?: boolean })
    : null
}

/** The inviter, an Admin, with an open market and Invitations for both newcomers. */
async function setUp(inviter: Page) {
  await signIn(inviter, INVITER)
  if (!(await me(inviter))) {
    const joined = await inviter.request.post('/api/createuser', {
      data: { username: 'ui_welcome_inviter' },
    })
    expect(joined.ok(), await joined.text()).toBe(true)
  }
  const market = await inviter.request.post('/api/v0/market', {
    data: {
      question: 'Will the welcome tea run out?',
      closeTime: Date.now() + 7 * DAY,
      liquidityTier: 100,
      outcomeType: 'BINARY',
      initialProb: 50,
    },
  })
  expect(market.ok(), await market.text()).toBe(true)

  const listed = await inviter.request.get('/api/admin-invitations')
  const invited = ((await listed.json()) as { email: string }[]).map((i) => i.email)
  for (const [email, startingMana] of [
    [NEWCOMER, 500],
    [SKIPPER, 800],
    [EARLY, 300],
  ] as const) {
    if (invited.includes(email)) continue
    const response = await inviter.request.post('/api/admin-create-invitation', {
      data: { email, startingMana, send: false },
    })
    expect(response.ok(), await response.text()).toBe(true)
  }
}

test('a new Member picks a username, reads the welcome, bets, and never sees it again', async ({
  browser,
  baseURL,
}) => {
  const inviter = await visitor(browser, baseURL, INVITER)
  const page = await visitor(browser, baseURL, NEWCOMER)
  try {
    await setUp(inviter)

    await test.step('sign in and pick a username', async () => {
      await page.goto('/')
      await expect(page).toHaveURL(/\/sign-in/)
      const seen = codesSentTo(NEWCOMER)
      const send = page.getByRole('button', { name: 'Email me a code' })
      await expect(async () => {
        await page.getByLabel('Email').fill(NEWCOMER)
        await expect(send).toBeEnabled({ timeout: 1000 })
      }).toPass()
      await send.click()
      await page.getByLabel('Code').fill(await nextCode(NEWCOMER, seen))
      await expect(page).toHaveURL(/\/onboarding/)
      const join = page.getByRole('button', { name: 'Join' })
      await expect(async () => {
        await page.getByLabel('Username').fill('ui_welcome_newcomer')
        await expect(join).toBeEnabled({ timeout: 1000 })
      }).toPass()
      await join.click()
      await expect(page).toHaveURL('/welcome')
    })

    await test.step('the welcome page comes with what it shows', async () => {
      await expect(page.getByRole('heading', { level: 1, name: 'Welcome' })).toBeVisible()
      await expect(page).toHaveTitle(/^Welcome · /)
      await expect(page.locator('[data-slot="welcome-backdrop"]')).toHaveCount(1)
      // A page of its own: no navigation to wander off by.
      await expect(
        page.locator('nav[aria-label="Sidebar"], nav[aria-label="Bottom navigation"]')
      ).toHaveCount(0)
      // The Invitation's amount, not a fixed one.
      await expect(page.getByText('Ṁ500', { exact: true })).toBeVisible()
      await expect(
        page.getByText(/70% means the market expects it about 7 times out of 10/)
      ).toBeVisible()

      // The busiest open market, with its real chance.
      const { market } = (await (await page.request.get('/api/welcome')).json()) as {
        market: { question: string; prob: number }
      }
      const example = page.locator('figure')
      await expect(example.getByRole('link', { name: market.question })).toBeVisible()
      await expect(example.getByText(`${Math.round(market.prob * 100)}%`)).toBeVisible()
      await expect(page.getByRole('radio', { name: 'Ṁ10' })).toHaveAttribute('aria-checked', 'true')
    })

    await test.step('a first bet, in words, then on to Markets', async () => {
      await page.getByRole('button', { name: 'Bet YES' }).click()
      await expect(page.getByText(/^You bet Ṁ10 on YES\. The chance is now \d+%\.$/)).toBeVisible()
      expect((await me(page))?.balance).toBe(490)
      await page.getByRole('button', { name: 'Go to Markets' }).click()
      await expect(page).toHaveURL('/')
      await expect(page.getByRole('heading', { level: 1, name: 'Markets' })).toBeVisible()
    })

    await test.step('the welcome shows once', async () => {
      expect((await me(page))?.shouldShowWelcome).toBe(false)
      await page.goto('/welcome')
      await expect(page).toHaveURL('/')
    })
  } finally {
    await inviter.context().close()
    await page.context().close()
  }
})

/** Signs `email` in through the API and gives them a username. */
async function joinAs(page: Page, email: Email, username: string) {
  await signIn(page, email)
  if (!(await me(page))) {
    const joined = await page.request.post('/api/createuser', { data: { username } })
    expect(joined.ok(), await joined.text()).toBe(true)
  }
}

test('a new Member can skip the welcome, and it stays skipped', async ({ browser, baseURL }) => {
  const inviter = await visitor(browser, baseURL, INVITER)
  const page = await visitor(browser, baseURL, SKIPPER)
  try {
    await setUp(inviter)
    await joinAs(page, SKIPPER, 'ui_welcome_skipper')
    expect((await me(page))?.shouldShowWelcome).toBe(true)

    let beacons = 0
    await page.route(TRACKER, (route) => {
      beacons++
      return route.fulfill({ contentType: 'text/javascript', body: '' })
    })
    const welcome = await page.goto('/welcome?next=%2Flink%2Fsecret-slug')
    // Its address can carry a Mana Link: no referrer path, and no tracker.
    expect(welcome?.headers()['referrer-policy']).toBe('strict-origin')
    await expect(page.getByText('Ṁ800', { exact: true })).toBeVisible()
    await hydrated(page)
    expect(beacons).toBe(0)
    // Rendering it was seeing it.
    expect((await me(page))?.shouldShowWelcome).toBe(false)

    await page.getByRole('link', { name: 'Skip', exact: true }).click()
    await expect(page).toHaveURL('/link/secret-slug')
    // No bet was placed.
    expect((await me(page))?.balance).toBe(800)

    await page.goto('/welcome')
    await expect(page).toHaveURL('/')
    await expect(page.getByRole('heading', { level: 1, name: 'Markets' })).toBeVisible()
  } finally {
    await inviter.context().close()
    await page.context().close()
  }
})

test('Skip before the page’s script loads leaves the welcome seen', async ({
  browser,
  baseURL,
}) => {
  const inviter = await visitor(browser, baseURL, INVITER)
  const page = await visitor(browser, baseURL, EARLY)
  try {
    await setUp(inviter)
    await joinAs(page, EARLY, 'ui_welcome_early')
    expect((await me(page))?.shouldShowWelcome).toBe(true)

    // Before the page's script runs, Skip is a plain link. The server
    // cleared the welcome as it rendered the page, so it stays seen.
    const noScript = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
      storageState: await page.context().storageState(),
      extraHTTPHeaders: { 'cf-connecting-ip': ADDRESSES[EARLY] },
    })
    try {
      const early = await noScript.newPage()
      await early.goto('/welcome?next=%2Fhow-it-works')
      await expect(early.getByText('Ṁ300', { exact: true })).toBeVisible()
      await early.getByRole('link', { name: 'Skip', exact: true }).click()
      await expect(early).toHaveURL('/how-it-works')
      expect((await me(page))?.shouldShowWelcome).toBe(false)
      await early.goto('/welcome?next=%2Fhow-it-works')
      await expect(early).toHaveURL('/how-it-works')
    } finally {
      await noScript.close()
    }
  } finally {
    await inviter.context().close()
    await page.context().close()
  }
})
