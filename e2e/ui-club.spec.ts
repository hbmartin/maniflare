import { expect, test, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

// Signs in as the Club's test Member, who joins on the first visit.
async function signInMember(page: Page) {
  await signIn(page, 'club')
  const me = await page.request.get('/api/v0/me')
  if (!me.ok()) await join(page, 'club')
}

async function fitsViewport(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(0)
}

// Signed out, the proxy sends every address to sign-in before redirects run.
// A Member of its own, so the Club's other tests stay under the sign-in limit.
test('sends the old Club addresses to its tabs', async ({ page }) => {
  await signIn(page, 'club-redirects')
  const me = await page.request.get('/api/v0/me')
  if (!me.ok()) await join(page, 'club-redirects')
  const { request } = page
  const moved = [
    ['/explore', '/club'],
    ['/feed', '/club'],
    ['/live', '/club'],
    ['/activity', '/club'],
    ['/leaderboards', '/club/leaderboard'],
    ['/club/members', '/club/leaderboard'],
    ['/calibration', '/club/calibration'],
    ['/leagues', '/club/leagues'],
    ['/leagues/44/silver/a', '/club/leagues/44/silver/a'],
    // Query values pass through a redirect.
    ['/?t=Users', '/club/leaderboard?t=Users'],
    // A Member's calibration still moves to their performance page.
    ['/someone/calibration', '/someone/performance'],
  ]
  for (const [from, to] of moved) {
    const response = await request.get(from, { maxRedirects: 0 })
    expect(response.status(), from).toBe(308)
    expect(response.headers().location, from).toBe(to)
  }
  // `club` is reserved: its calibration is the Club's tab.
  const tab = await request.get('/club/calibration', { maxRedirects: 0 })
  expect(tab.status(), '/club/calibration').toBe(200)
})

test('the Club lists activity by market, filters it and holds what is new', async ({
  page,
  browser,
  baseURL,
}) => {
  const author = await browser.newPage({ baseURL })
  try {
    await signIn(author, 'club-author')
    await join(author, 'club-author')
    const question = 'Will the Club page show this market?'
    const created = await author.request.post('/api/v0/market', {
      data: { question, outcomeType: 'BINARY', initialProb: 50, liquidityTier: 100 },
    })
    expect(created.ok(), await created.text()).toBe(true)
    const { id } = (await created.json()) as { id: string }

    await signInMember(page)
    await page.goto('/club')
    await expect(page.getByRole('heading', { level: 1, name: 'Club' })).toBeVisible()
    const tabs = page.getByRole('navigation', { name: 'Club' })
    await expect(tabs.getByRole('link', { name: 'Activity' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    // The test Member joins as an Admin, who may invite.
    await expect(
      page.getByRole('complementary', { name: 'Invite' }).getByRole('link', { name: 'Invite' })
    ).toHaveAttribute('href', '/me/invitations')

    const market = page.getByRole('listitem').filter({ hasText: question })
    await expect(market.getByText('created this market')).toBeVisible()
    // The feed is for reading: betting happens on the market.
    await expect(market.getByRole('button', { name: /^(Yes|No)$/ })).toHaveCount(0)

    const filters = page.getByRole('group', { name: 'Show' })
    await filters.getByRole('button', { name: 'Comments' }).click()
    await expect(filters.getByRole('button', { name: 'Comments' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(market).toHaveCount(0)
    await filters.getByRole('button', { name: 'All' }).click()
    await expect(market.getByText('created this market')).toBeVisible()

    // A bet while the page is open waits behind the pill.
    const bet = await author.request.post('/api/v0/bet', {
      data: { contractId: id, outcome: 'YES', amount: 10 },
    })
    expect(bet.ok(), await bet.text()).toBe(true)
    const pill = page.getByRole('button', { name: /^\d+ new$/ })
    await expect(pill).toBeVisible()
    await pill.click()
    await expect(pill).toHaveCount(0)
    await expect(market.getByText('created this market')).toBeVisible()
  } finally {
    await author.close()
  }
})

test('the Leaderboard ranks every Member, by profit or total gain', async ({ page }) => {
  await signInMember(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/club/leaderboard')
  const tabs = page.getByRole('navigation', { name: 'Club' })
  await expect(tabs.getByRole('link', { name: 'Leaderboard' })).toHaveAttribute(
    'aria-current',
    'page'
  )
  const rankBy = page.getByRole('radiogroup', { name: 'Rank by' })
  await expect(rankBy.getByRole('radio', { name: 'Betting profit' })).toHaveAttribute(
    'aria-checked',
    'true'
  )
  await expect(page.getByText('What each member has won or lost betting.')).toBeVisible()

  // A Member who hasn't bet is ranked too.
  const me = page
    .getByRole('list', { name: 'Leaderboard' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name: 'ui_club', exact: true }) })
  await expect(me).toContainText('no bets yet')
  await expect(page.getByText('Your rank')).toBeVisible()
  await fitsViewport(page)

  await rankBy.getByRole('radio', { name: 'Total gain' }).click()
  await expect(page.getByText(/net worth has grown since they joined/)).toBeVisible()
  await page
    .getByRole('radiogroup', { name: 'Period' })
    .getByRole('radio', { name: 'This month' })
    .click()
  await expect(page.getByText(/everything else, this month\.$/)).toBeVisible()
  await expect(me).toBeVisible()
})

test('calibration and Leagues are Club tabs', async ({ page }) => {
  await signInMember(page)
  await page.goto('/club/calibration')
  await expect(page.getByRole('heading', { name: 'Club calibration' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'See my calibration' })).toHaveAttribute(
    'href',
    '/my-calibration'
  )

  await page
    .getByRole('navigation', { name: 'Club' })
    .getByRole('link', { name: 'Leagues' })
    .click()
  await expect(page).toHaveURL(/\/club\/leagues/)
  await expect(page.getByText(/^Each month is a season\./)).toBeVisible()
  await expect(page.getByText(/cohort/i)).toHaveCount(0)
})
