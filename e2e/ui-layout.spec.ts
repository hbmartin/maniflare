import { expect, test, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

// Stage 4 of the UI review, layout: phones scroll the document, every page
// has one h1 that its tab title and nav label repeat, market cards keep their
// buttons outside their link, and the Send mana and Invite pages.

const DAY = 86_400_000
const PHONE = { width: 390, height: 664 }

// Signs a fixture in, joining on the first visit, so a retry starts cleanly.
async function member(page: Page, fixture: Parameters<typeof signIn>[1]) {
  await signIn(page, fixture)
  const me = await page.request.get('/api/v0/me')
  if (me.ok()) {
    const { username } = await me.json()
    return { username: username as string }
  }
  return join(page, fixture)
}

async function create(page: Page, question: string) {
  const result = await page.request.post('/api/v0/market', {
    data: {
      question,
      closeTime: Date.now() + 7 * DAY,
      liquidityTier: 100,
      outcomeType: 'BINARY',
      initialProb: 50,
    },
  })
  expect(result.ok(), await result.text()).toBe(true)
  const { id, url } = await result.json()
  return { id: id as string, path: new URL(url, 'http://localhost').pathname }
}

/**
 * The phone layout of the page shown: the document scrolls, no element
 * scrolls the page in its place, nothing is wider than the window, and the
 * end of the page clears the bottom navigation.
 */
async function expectPhoneLayout(page: Page) {
  await expect(page.locator('h1')).toHaveCount(1)
  await page.evaluate(() => document.fonts.ready)
  const layout = await page.evaluate(() => {
    const root = document.scrollingElement!
    const tall = root.scrollHeight > root.clientHeight + 1
    window.scrollTo(0, root.scrollHeight)
    const scrolled = root.scrollTop
    // A scroller standing in for the page: one nearly as big as the window.
    const innerScrollers = Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .filter((element) => {
        if (element.closest('dialog, [role="dialog"]')) return false
        if (!/auto|scroll/.test(getComputedStyle(element).overflowY)) return false
        if (element.scrollHeight <= element.clientHeight + 1) return false
        const { width, height } = element.getBoundingClientRect()
        return height >= innerHeight * 0.6 && width >= innerWidth * 0.9
      })
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`)
    const frame = document.querySelector('[data-page-sidebar]')!
    // The footer, or the main content of a page without one.
    const end = frame.lastElementChild!.getBoundingClientRect().bottom
    const bar = document
      .querySelector('nav[aria-label="Bottom navigation"]')!
      .getBoundingClientRect().top
    // The phone header: the page's own header, outside its main content.
    const headerTop = frame.querySelector(':scope > header')?.getBoundingClientRect().top
    window.scrollTo(0, 0)
    return {
      tall,
      scrolled,
      innerScrollers,
      bodyPosition: getComputedStyle(document.body).position,
      overflow: root.scrollWidth - root.clientWidth,
      end,
      bar,
      headerTop,
    }
  })
  expect(layout.bodyPosition).not.toBe('fixed')
  expect(layout.innerScrollers).toEqual([])
  if (layout.tall) expect(layout.scrolled).toBeGreaterThan(0)
  expect(layout.overflow).toBeLessThanOrEqual(0)
  expect(layout.end).toBeLessThanOrEqual(layout.bar + 1)
  // The phone header stays at the top as the page scrolls.
  expect(layout.headerTop).toBe(0)
}

test('on a phone the document scrolls on Home, a market, My bets, Club and the Inbox', async ({
  page,
}) => {
  await member(page, 'layout-phone')
  const markets: Awaited<ReturnType<typeof create>>[] = []
  for (const question of [
    'Will the swimming pool reopen in spring?',
    'Will the bakery add a Sunday shift?',
    'Will the choir reach forty singers?',
    'Will the allotments get a new shed?',
    'Will the cinema show a silent film?',
    'Will the market square get more benches?',
  ])
    markets.push(await create(page, question))
  for (const market of markets.slice(0, 4)) {
    const bet = await page.request.post('/api/v0/bet', {
      data: { contractId: market.id, outcome: 'YES', amount: 10 },
    })
    expect(bet.ok(), await bet.text()).toBe(true)
  }

  await page.setViewportSize(PHONE)
  for (const path of ['/', markets[0].path, '/me/bets', '/club', '/inbox']) {
    await test.step(path, async () => {
      await page.goto(path)
      await expectPhoneLayout(page)
    })
  }

  await test.step('market detail keeps its gutters at narrow and tablet widths', async () => {
    for (const width of [320, 820]) {
      await page.setViewportSize({ width, height: 844 })
      await page.goto(markets[0].path)
      await expectPhoneLayout(page)
      const article = page.getByRole('article')
      const title = article.getByRole('heading', { level: 1 })
      const bounds = (await title.boundingBox())!
      expect(bounds.x).toBeGreaterThanOrEqual(16)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width - 16)
    }
  })
  await page.setViewportSize(PHONE)

  await test.step('My bets keeps its title in view as it scrolls', async () => {
    await page.goto('/me/bets')
    const title = page.getByRole('heading', { level: 1, name: 'My bets' })
    await expect(title).toBeVisible()
    await page.evaluate(() => window.scrollTo(0, document.scrollingElement!.scrollHeight))
    const header = (await page.getByRole('banner').boundingBox())!
    const box = (await title.boundingBox())!
    // Stuck just below the phone header.
    expect(box.y).toBeGreaterThanOrEqual(header.y + header.height - 1)
    expect(box.y).toBeLessThan(header.y + header.height + 48)
  })
})

test('every page has one h1, and the tab title and nav label repeat it', async ({ page }) => {
  const { username } = await member(page, 'layout-titles')
  await page.setViewportSize({ width: 1364, height: 900 })
  const market = await create(page, 'Will the ferry timetable change in June?')
  const sidebar = page.getByRole('navigation', { name: 'Sidebar' })

  for (const [path, h1] of [
    ['/', 'Markets'],
    ['/me/bets', 'My bets'],
    ['/create', 'Create'],
    ['/club', 'Club'],
    ['/inbox', 'Inbox'],
  ]) {
    await page.goto(path)
    await expect(page.locator('h1')).toHaveText(h1)
    await expect(page).toHaveTitle(new RegExp(`^${h1} · `))
    await expect(sidebar.locator('a[aria-current="page"]')).toContainText(h1)
  }

  for (const [path, h1] of [
    [market.path, 'Will the ferry timetable change in June?'],
    ['/club/leaderboard', 'Club'],
    ['/settings', 'Settings'],
    ['/how-it-works', 'How it works'],
    ['/send-mana', 'Send mana'],
    ['/me/invitations', 'Invite'],
    ['/' + username, null],
    [`/${username}/performance`, 'Performance'],
    ['/admin', 'Admin'],
    ['/admin/invitations', 'Invitations'],
    ['/admin/members', 'Members'],
    ['/admin/txns', 'Transactions'],
    ['/admin/manalinks', 'Manalinks'],
    ['/admin/jobs', 'Scheduled jobs'],
    ['/admin/stats', 'Activity statistics'],
    ['/admin/analytics', 'Analytics'],
    ['/styles', 'Design system'],
    ['/no-such-page-for-layout', 'Page not found'],
  ] as const) {
    await test.step(path, async () => {
      await page.goto(path)
      const heading = page.locator('h1')
      await expect(heading).toHaveCount(1)
      if (h1) await expect(heading).toHaveText(h1)
      const text = (await heading.textContent())!.trim()
      expect(text.length).toBeGreaterThan(0)
      expect(await page.title()).toContain(text)
    })
  }
})

test('a market card is one link, with its buttons beside it', async ({ page }) => {
  const { username } = await member(page, 'layout-card')
  const market = await create(page, 'Will the harbour light be repainted?')
  await page.setViewportSize(PHONE)
  await page.goto('/' + username + '?tab=markets')

  const row = page.locator(`li[data-market-id="${market.id}"]`)
  await expect(row).toBeVisible()
  await expect(row.getByRole('link')).toHaveCount(1)
  await expect(row.getByRole('link')).toHaveAttribute('href', market.path)
  const bet = row.getByRole('button', { name: 'Bet on Will the harbour light be repainted?' })
  await expect(bet).toBeVisible()
  // The button is beside the link, not inside it, and big enough to tap.
  expect(await bet.evaluate((button) => button.closest('a'))).toBeNull()
  expect((await bet.boundingBox())!.height).toBeGreaterThanOrEqual(44)

  // The button opens the bet, not the market.
  await bet.click()
  await expect(dialogPanel(page)).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/' + username)
  await page.keyboard.press('Escape')

  await row.getByRole('link').click()
  await expect(page).toHaveURL(market.path)
})

test('Send mana explains the QR code and shows the transfer history', async ({ page }) => {
  await member(page, 'layout-send')
  await page.setViewportSize(PHONE)
  await page.goto('/send-mana')
  await expect(page.getByRole('heading', { level: 1, name: 'Send mana' })).toBeVisible()
  await expect(page.getByText(/Receive shows a QR code/)).toBeVisible()
  const history = page.getByRole('region', { name: 'Transfer history' })
  await expect(history.getByText('No transfers yet')).toBeVisible()
  await expect(history.getByRole('button', { name: 'Yours' })).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await history.getByRole('button', { name: 'Send mana' }).click()
  await expect(dialogPanel(page)).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Receive', exact: true }).click()
  const qr = page.getByRole('dialog', { name: 'Receive mana' })
  await expect(qr).toContainText('A member who scans this code can send you')
  await expect(qr.locator('img')).toHaveAttribute('src', /send-mana/)
})

test('Invite shows an email error only after leaving the field, and links who joined', async ({
  page,
  browser,
  baseURL,
}) => {
  await member(page, 'layout-invite')
  await page.goto('/me/invitations')
  await expect(page.getByRole('heading', { level: 1, name: 'Invite' })).toBeVisible()
  const email = page.getByLabel('Email', { exact: true })
  const problem = page.getByText(/like name@example\.com/)

  await email.fill('ann')
  await expect(problem).toHaveCount(0)
  await expect(email).not.toHaveAttribute('aria-invalid', 'true')
  await email.blur()
  await expect(problem).toBeVisible()
  await expect(email).toHaveAttribute('aria-invalid', 'true')

  await email.fill('')
  await page.getByRole('button', { name: 'Invite', exact: true }).click()
  await expect(page.getByText('Enter an email address.')).toBeVisible()
  await expect(email).toBeFocused()

  const invitee = await browser.newPage({ baseURL })
  try {
    const joined = page.locator('a[href="/ui_layout_invitee"]')
    const mine = await (await page.request.get('/api/my-invitations')).json()
    const invited = (mine.invitations as { email: string }[]).some(
      (invitation) => invitation.email === 'ui-layout-invitee@e2e.test'
    )
    if (!invited) {
      await email.fill('ui-layout-invitee@e2e.test')
      await page.getByRole('button', { name: 'Invite', exact: true }).click()
      await expect(
        page.getByText('Invitation created. The email was written to Workers Logs.')
      ).toBeVisible()
      await expect(email).toHaveValue('')
      await signIn(invitee, 'layout-invitee')
      await join(invitee, 'layout-invitee')
    }
    await page.reload()
    await expect(page.getByText('joined as')).toBeVisible()
    await expect(joined).toBeVisible()
  } finally {
    await invitee.close()
  }
})

// Headless UI's dialog element holds only fixed layers, so it has no box of
// its own for Playwright to see: what shows is its panel.
function dialogPanel(page: Page) {
  return page.getByRole('dialog').locator('[id^="headlessui-dialog-panel"]')
}
