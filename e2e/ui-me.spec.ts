import { expect, test, type Page } from '@playwright/test'

import { codesSentTo, nextCode } from './codes'

// My bets, profiles, Settings and Performance (UX Stage 3, Part D).

const DAY = 86_400_000

// Each visitor has its own address, so sign-in rate limits stay apart.
const visitors = {
  bets: '10.0.4.1',
  profile: '10.0.4.2',
  'profile-viewer': '10.0.4.3',
  settings: '10.0.4.4',
  performance: '10.0.4.5',
  birthday: '10.0.4.6',
}

async function member(page: Page, visitor: keyof typeof visitors) {
  const email = 'me-' + visitor + '@e2e.test'
  const headers = { 'cf-connecting-ip': visitors[visitor] }
  const seen = codesSentTo(email)
  const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  })
  expect(sent.status()).toBe(200)
  const signedIn = await page.request.post('/api/auth/sign-in/email-otp', {
    headers,
    data: { email, otp: await nextCode(email, seen) },
  })
  expect(signedIn.status()).toBe(200)
  const username = 'me_' + visitor.replaceAll('-', '_')
  const joined = await page.request.post('/api/createuser', { data: { username } })
  expect(joined.ok(), await joined.text()).toBe(true)
  return { email, username }
}

async function createMarket(page: Page, question: string) {
  const result = await page.request.post('/api/v0/market', {
    data: {
      question,
      outcomeType: 'BINARY',
      initialProb: 60,
      closeTime: Date.now() + 7 * DAY,
      liquidityTier: 100,
      description: 'Resolves on the day.',
    },
  })
  expect(result.ok(), await result.text()).toBe(true)
  return (await result.json()) as { id: string }
}

async function bet(page: Page, contractId: string, extra: Record<string, unknown> = {}) {
  const result = await page.request.post('/api/v0/bet', {
    data: { contractId, outcome: 'YES', amount: 10, ...extra },
  })
  expect(result.ok(), await result.text()).toBe(true)
}

test('My bets shows the portfolio, each tab with its totals, and the History', async ({ page }) => {
  await member(page, 'bets')
  const question = 'Will the bake sale raise enough for the trip?'
  const market = await createMarket(page, question)
  await bet(page, market.id)
  await bet(page, market.id, { limitProb: 0.1 })

  await page.goto('/me/bets')
  await expect(page.getByRole('heading', { level: 1, name: 'My bets' })).toBeVisible()
  const money = page.getByRole('region', { name: 'Your money' })
  for (const figure of ['Net worth', 'Balance', 'In positions', 'Betting profit', 'Total gain'])
    // A term's info tip mentions the other figures, so match its start.
    await expect(money.locator('dt').filter({ hasText: new RegExp(`^${figure}`) })).toBeVisible()
  // The old way to the portfolio and the footer links are gone.
  await expect(page.getByRole('link', { name: /Balance & net worth|Portfolio/ })).toHaveCount(0)

  const netWorthHistory = money.getByText('Net worth history and club stats')
  await expect(money.getByRole('figure')).toBeHidden()
  await netWorthHistory.click()
  await expect(money.getByRole('figure')).toBeVisible()
  await netWorthHistory.click()

  const views = page.getByRole('navigation', { name: 'Bet views' })
  await expect(views.getByRole('link')).toHaveText([
    'Open',
    'Orders',
    'Created',
    'Settled',
    'History',
  ])
  const row = page.getByRole('listitem').filter({ hasText: question })
  // The Chance now (and its move over 24 hours, once it has moved).
  await expect(row).toContainText(/\d+% chance/)
  await expect(page.getByRole('status').filter({ hasText: '1 open position' })).toContainText(
    'Value now'
  )

  await views.getByRole('link', { name: 'Orders' }).click()
  await expect(page.getByRole('status').filter({ hasText: '1 limit order' })).toContainText(
    'unfilled'
  )
  await views.getByRole('link', { name: 'Created' }).click()
  await expect(page.getByRole('status').filter({ hasText: '1 market' })).toBeVisible()

  // ?tab= is read in any case.
  await page.goto('/me/bets?tab=History')
  await expect(views.getByRole('link', { name: 'History' })).toHaveAttribute('aria-current', 'page')
  const history = page.getByRole('region', { name: 'History' })
  // A spinner is a status too while the log loads.
  await expect(history.getByRole('status').filter({ hasText: 'Net change' })).toBeVisible()
})

test('a profile is the same for every viewer, with four tabs and old addresses redirected', async ({
  page,
  browser,
  baseURL,
}) => {
  const { username } = await member(page, 'profile')
  await createMarket(page, 'Will the choir sing at the fair?')
  const viewer = await browser.newPage({ baseURL })
  try {
    await member(viewer, 'profile-viewer')
    for (const visitor of [page, viewer]) {
      await visitor.goto('/' + username)
      await expect(visitor.getByRole('heading', { level: 1, name: username })).toBeVisible()
      await expect(visitor.getByText(/^Joined /)).toBeVisible()
      for (const figure of ['Rank', 'Markets created', 'Betting profit'])
        await expect(visitor.locator('dt').filter({ hasText: figure })).toBeVisible()
      await expect(
        visitor.locator('dt', { hasText: 'Markets created' }).locator('+ dd')
      ).toHaveText('1')
      // Calibration needs resolved markets first.
      await expect(visitor.getByRole('link', { name: 'Calibration and performance' })).toHaveCount(
        0
      )
      const tabs = visitor.getByRole('tablist')
      await expect(tabs.getByRole('tab')).toHaveText([
        'Markets',
        'Bets',
        'Comments',
        'Achievements',
      ])
      for (const name of ['Markets', 'Bets', 'Comments', 'Achievements']) {
        await tabs.getByRole('tab', { name }).click()
        await expect(tabs.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
        await expect(visitor.getByRole('tabpanel')).toBeVisible()
      }
      for (const gone of ['Summary', 'Balance log', 'Transfers', 'Settings'])
        await expect(tabs.getByRole('tab', { name: gone })).toHaveCount(0)
    }

    // The join date stands alone, so the keyboard reaches its exact time.
    await viewer.goto('/' + username)
    const joinedDate = viewer.getByText(/^Joined /).locator('[tabindex="0"]')
    await expect(joinedDate).toHaveAttribute('aria-description', /\d{4}, \d{1,2}:\d{2}/)
    for (
      let presses = 0;
      presses < 80 && !(await joinedDate.evaluate((el) => el === document.activeElement));
      presses++
    )
      await viewer.keyboard.press('Tab')
    await expect(joinedDate).toBeFocused()
    await expect(viewer.getByRole('tooltip')).toHaveText(/\d{4}, \d{1,2}:\d{2}/)

    // The owner edits in Settings; anyone else can follow.
    await page.goto('/' + username)
    await expect(page.getByRole('link', { name: 'Edit profile' })).toHaveAttribute(
      'href',
      '/settings'
    )
    await viewer.goto('/' + username)
    await expect(viewer.getByRole('link', { name: 'Edit profile' })).toHaveCount(0)
    await expect(viewer.getByRole('button', { name: 'More for ' + username })).toBeVisible()

    // ?tab= is read in any case; an older name goes to the tab's own.
    await viewer.goto('/' + username + '?tab=Bets')
    await expect(viewer.getByRole('tab', { name: 'Bets' })).toHaveAttribute('aria-selected', 'true')
    await viewer.goto('/' + username + '?tab=trades')
    await expect(viewer).toHaveURL('/' + username + '?tab=bets')
    await viewer.goto('/' + username + '?tab=questions')
    await expect(viewer).toHaveURL('/' + username + '?tab=markets')

    // A tab that moved: the owner follows it to its page, anyone else stays.
    await page.goto('/' + username + '?tab=summary')
    await expect(page).toHaveURL('/me/bets')
    await page.goto('/' + username + '?tab=balance-changes')
    await expect(page).toHaveURL('/me/bets?tab=history')
    await page.goto('/' + username + '?tab=payments')
    await expect(page).toHaveURL('/send-mana')
    await page.goto('/me?tab=account')
    await expect(page).toHaveURL('/settings')
    await viewer.goto('/' + username + '?tab=summary')
    await expect(viewer).toHaveURL('/' + username)
  } finally {
    await viewer.close()
  }
})

test('Settings holds the profile, sign-in email, timezone, theme, notifications, key and sign out', async ({
  page,
}) => {
  const { email, username } = await member(page, 'settings')
  await page.goto('/settings')
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  for (const section of [
    'Profile',
    'Sign-in email',
    'Timezone and theme',
    'Notifications',
    'Personal API key',
    'Sign out',
  ])
    await expect(page.getByRole('heading', { level: 2, name: section, exact: true })).toBeVisible()
  await expect(page.getByLabel('Username', { exact: true })).toHaveValue(username)
  await expect(page.getByRole('region', { name: 'Sign-in email' })).toContainText(email)
  await expect(
    page.getByRole('region', { name: 'Sign-in email' }).getByRole('textbox')
  ).toHaveCount(0)
  await expect(page.getByRole('combobox', { name: /Timezone/ })).toBeVisible()
  await expect(page.getByLabel('Name for a new API key')).toBeVisible()
  await expect(page.getByRole('link', { name: /Explore/ })).toHaveCount(0)

  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page).not.toHaveURL('/settings')
})

test('Performance shows Betting profit and says how many markets Calibration needs', async ({
  page,
}) => {
  const { username } = await member(page, 'performance')
  await page.goto('/' + username + '/performance')
  await expect(page.getByRole('heading', { level: 1, name: 'Performance' })).toBeVisible()
  for (const tile of ['All time', 'Last 12 months'])
    await expect(page.locator('dt').filter({ hasText: tile })).toBeVisible()
  await expect(
    page.getByText(/bet on 5 markets that resolved YES or NO\. 5 more to go\./)
  ).toBeVisible()
  // The sample is greyed out and hidden from screen readers.
  await expect(page.getByRole('img', { name: 'Calibration chart' })).toHaveCount(0)
  await expect(page.getByText('Brier score')).toHaveCount(0)
})

test('a birthday saves as a whole date, and the last one picked is the one kept', async ({
  page,
}) => {
  await member(page, 'birthday')
  await page.goto('/settings')
  const month = page.getByLabel('Birthday month')
  const day = page.getByLabel('Birthday day')
  const status = page.getByRole('group', { name: /^Birthday/ }).getByRole('status')
  const saved = async () => (await (await page.request.get('/api/v0/me')).json()).birthday

  await month.selectOption('03')
  await expect(status).toHaveText('Pick a day too.')
  // Two saves in a row: the second waits for the first, and wins.
  await day.selectOption('05')
  await month.selectOption('04')
  await expect(status).toHaveText('Saved')
  await expect.poll(saved).toBe('04-05')
  // A day the month doesn't have is never sent.
  await day.selectOption('31')
  await expect(status).toHaveText('That month doesn’t have that day.')
  expect(await saved()).toBe('04-05')
  await page.reload()
  await expect(month).toHaveValue('04')
  await expect(day).toHaveValue('05')
})
