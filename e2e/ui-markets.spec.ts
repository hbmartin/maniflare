import { expect, test, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

const DAY = 86_400_000
const rule = 'We will use the final results posted by the organizers.'

async function create(
  page: Page,
  question: string,
  days: number,
  choices?: Record<string, number>
) {
  const result = await page.request.post('/api/v0/market', {
    data: {
      question,
      closeTime: Date.now() + days * DAY,
      liquidityTier: 100,
      description: rule,
      ...(choices
        ? {
            outcomeType: 'MULTIPLE_CHOICE',
            answers: Object.keys(choices),
            answerProbs: Object.values(choices),
            shouldAnswersSumToOne: true,
            addAnswersMode: 'DISABLED',
          }
        : { outcomeType: 'BINARY', initialProb: 65 }),
    },
  })
  expect(result.ok(), await result.text()).toBe(true)
  const { id, url } = await result.json()
  return { id: id as string, path: new URL(url, 'http://localhost').pathname, question }
}

async function fitsViewport(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(0)
}

test('Markets separates deadlines and personal follows and opens one link per row', async ({
  page,
  browser,
  baseURL,
}) => {
  const author = await browser.newPage({ baseURL })
  try {
    await signIn(author, 'discovery-author')
    await join(author, 'discovery-author')
    await signIn(page, 'discovery')
    await join(page, 'discovery')
    const later = await create(author, 'Will the race sell out?', 9)
    const first = await create(author, 'Will it rain at the trail race?', 1)
    const held = await create(author, 'Will a runner break the record?', 14)
    const team = await create(author, 'Which team will win the race?', 6, {
      Owls: 15,
      Otters: 55,
      Foxes: 30,
    })
    const latest = await create(author, 'Will we have 50 volunteers?', 21)
    const bet = await page.request.post('/api/v0/bet', {
      data: { contractId: held.id, outcome: 'YES', amount: 10 },
    })
    expect(bet.ok(), await bet.text()).toBe(true)
    const follow = await page.request.post('/api/v0/follow-contract', {
      data: { contractId: team.id, follow: true },
    })
    expect(follow.ok(), await follow.text()).toBe(true)

    await test.step('renders the first page before JavaScript and respects blocked markets', async () => {
      const block = await page.request.post(`/api/v0/market/${first.id}/block`, { data: {} })
      expect(block.ok()).toBe(true)
      const context = await browser.newContext({
        baseURL,
        storageState: await page.context().storageState(),
        javaScriptEnabled: false,
      })
      try {
        const document = await context.newPage()
        const response = await document.goto('/?s=newest&f=open&ct=ALL&hb=0')
        expect(response?.headers()['cache-control']).toContain('private')
        const rows = document.getByRole('list', { name: 'Market results' })
        await expect(rows.locator(`[data-market-id="${latest.id}"] a`)).toContainText(
          latest.question
        )
        await expect(rows.getByText(first.question)).toHaveCount(0)
        expect(await response?.text()).not.toContain(rule)
      } finally {
        await context.close()
        const unblock = await page.request.post(`/api/v0/market/${first.id}/unblock`, { data: {} })
        expect(unblock.ok()).toBe(true)
      }
    })

    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    const startupRequests: string[] = []
    const recordRequest = (request: { url: () => string }) => {
      startupRequests.push(new URL(request.url()).pathname)
    }
    page.on('request', recordRequest)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: 'Markets' })).toBeVisible()
    const odds = page.getByRole('button', { name: 'About Reading a chance' })
    await expect(odds).toBeEnabled()
    await odds.press('Enter')
    const note = page.getByRole('dialog', { name: 'Reading a chance' })
    await expect(note).toContainText('7 times out of 10')
    const tip = (await note.boundingBox())!
    expect(tip.x).toBeGreaterThanOrEqual(0)
    expect(tip.x + tip.width).toBeLessThanOrEqual(390)
    await page.keyboard.press('Escape')
    await expect(note).toBeHidden()
    await expect(odds).toBeFocused()
    const rows = page.locator('li[data-market-id]')
    const row = (market: { question: string }) => rows.filter({ hasText: market.question })
    for (const [index, market] of [latest, team, held, first, later].entries()) {
      const item = rows.nth(index)
      await expect(item).toHaveAttribute('data-market-id', market.id)
      await expect(item.getByRole('link')).toHaveAttribute('href', market.path)
      await expect(item.getByRole('link')).toContainText(market.question)
      await expect(item.getByRole('button')).toHaveCount(0)
    }
    await expect(row(held)).toContainText(/YES position · worth Ṁ\d+/)
    page.off('request', recordRequest)
    expect(startupRequests.filter((path) => path === '/api/market-row-snapshots')).toHaveLength(1)
    expect(startupRequests).not.toContain('/api/search-markets-full')
    expect(startupRequests).not.toContain('/api/markets-by-ids')
    expect(startupRequests).not.toContain('/api/get-held-market-ids')
    await expect(row(latest)).toContainText('65%')
    await expect(row(team)).toContainText(/Otters\s*55%\s*Foxes\s*30%/)
    await expect(row(team)).not.toContainText('Owls')
    await fitsViewport(page)
    await page.evaluate(() => document.fonts.ready)
    const bar = page.getByRole('navigation', { name: 'Bottom navigation' })
    // Home's sections scroll away above the list: four rows fit between the
    // sticky phone header and controls, and the bottom navigation.
    const controls = page
      .getByRole('searchbox', { name: 'Search markets' })
      .locator('xpath=ancestor::fieldset')
    const header = (await page.getByRole('banner').boundingBox())!
    const firstRow = (await rows.nth(0).boundingBox())!
    const fourth = (await rows.nth(3).boundingBox())!
    expect(
      header.height + (await controls.boundingBox())!.height + fourth.y + fourth.height - firstRow.y
    ).toBeLessThanOrEqual((await bar.boundingBox())!.y)

    const closing = page.getByRole('button', { name: 'Closing soon', exact: true })
    await closing.click()
    await expect(closing).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get('f') === 'closing-week' && url.searchParams.get('s') === 'close-date'
    )
    await expect(row(first)).toBeVisible()
    await expect(row(team)).toBeVisible()
    await expect(row(later)).toHaveCount(0)
    const deadlines = await rows.evaluateAll((items) =>
      items.map((item) => Date.parse(item.querySelector('time')!.dateTime))
    )
    expect(deadlines).toEqual([...deadlines].sort((a, b) => a - b))

    const following = page.getByRole('button', { name: 'Following', exact: true })
    await following.press('Enter')
    await expect(following).toHaveAttribute('aria-pressed', 'true')
    await expect(row(team)).toBeVisible()
    await expect(row(held)).toBeVisible()
    await expect(rows).toHaveCount(2)
    // The list can render before the router commits the shareable URL in WebKit.
    await expect(page).toHaveURL((url) => url.searchParams.get('t') === 'Following')
    await page.reload()
    await expect(following).toHaveAttribute('aria-pressed', 'true')
    await expect(rows).toHaveCount(2)
    const search = page.getByRole('searchbox', { name: 'Search markets' })
    await search.fill('record')
    await expect(rows).toHaveCount(1)
    await expect(row(held)).toBeVisible()
    await search.fill('')
    await expect(row(team)).toBeVisible()

    await row(team).getByRole('link').press('Enter')
    await expect(page).toHaveURL(team.path)
    await expect(page.getByRole('heading', { level: 1, name: team.question })).toBeVisible()
    await expect(
      page.locator('section').filter({ hasText: 'How this resolves' }).getByText(rule)
    ).toBeVisible()
    for (const name of ['Otters', 'Foxes', 'Owls']) {
      await expect(page.getByRole('button', { name: 'Bet Yes on ' + name })).toBeVisible()
    }
    await fitsViewport(page)
    // Clearing the answer you're replying to keeps what you've typed open.
    await page
      .getByRole('button', { name: 'Bet Yes on Otters' })
      // The answer's own controls: its bet buttons and its options menu.
      .locator('xpath=ancestor::div[.//button[normalize-space()="Open options"]][1]')
      .getByRole('button', { name: 'Open options' })
      .click()
    await page.getByRole('menuitem', { name: 'Comment' }).click()
    const reply = page.getByRole('textbox', { name: 'Comment', exact: true })
    await reply.click()
    await page.keyboard.type('Otters swim fastest')
    await page.getByRole('button', { name: 'Stop replying to this answer' }).click()
    await expect(reply).toHaveValue('Otters swim fastest')
    await page.goBack()
    await expect(following).toHaveAttribute('aria-pressed', 'true')
    await expect(rows).toHaveCount(2)

    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    // A tap on the chance lands on the card's link, which covers the card.
    const chance = (await row(latest).getByText('65%', { exact: true }).boundingBox())!
    await page.mouse.click(chance.x + chance.width / 2, chance.y + chance.height / 2)
    await expect(page).toHaveURL(latest.path)
    await expect(page.getByRole('heading', { level: 1, name: latest.question })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'How this resolves' })).toBeVisible()
    await expect(page.getByText(rule)).toBeVisible()
    const history = page.getByRole('img', { name: /^Yes · / })
    await expect(history).toBeVisible()
    await expect(page.getByRole('radio', { name: 'All', exact: true })).toBeChecked()
    // Market tools load on demand and should still work on the first visit.
    // Members here are Admins, so the header's menu is Manage.
    await page.getByRole('button', { name: 'Manage', exact: true }).click()
    await page.getByRole('menuitem', { name: 'See info' }).click()
    const info = page.getByRole('dialog').getByText('Market created', { exact: true })
    await expect(info).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(info).toBeHidden()
    const yes = page.getByRole('button', { name: 'Bet YES', exact: true })
    await yes.press('Enter')
    const ticket = page
      .getByRole('dialog')
      .filter({ has: page.getByRole('textbox', { name: 'Bet amount' }) })
    const stake = ticket.getByRole('button', { name: 'About Bet amount' })
    await stake.press('Enter')
    await expect(ticket.getByRole('dialog', { name: 'Bet amount' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(stake).toBeFocused()
    await ticket.getByRole('textbox', { name: 'Bet amount' }).fill('10')
    await expect(ticket.getByRole('button', { name: /^Bet .*10 on YES/i })).toBeEnabled()
    for (const label of ['Profit if right', 'Loss if wrong', 'Total payout if right']) {
      await expect(ticket.getByText(label, { exact: true })).toBeVisible()
    }
    const advanced = ticket.getByText('Chance and payout tools', { exact: true })
    await expect(ticket.getByRole('button', { name: 'Edit payout' })).toBeHidden()
    await advanced.click()
    await expect(ticket.getByRole('button', { name: 'Edit payout' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(ticket).toBeHidden()
    await expect(yes).toBeFocused()
    await fitsViewport(page)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.bringToFront()
    await yes.click()
    await ticket.getByRole('textbox', { name: 'Bet amount' }).fill('10')
    const submit = ticket.getByRole('button', { name: /^Bet .*10 on YES/i })
    await submit.click()
    await expect(ticket).toBeHidden()
    await expect(history).toBeVisible()
    await page.setViewportSize({ width: 320, height: 720 })
    await page
      .getByRole('navigation', { name: 'Bottom navigation' })
      .getByRole('link', { name: 'My bets' })
      .click()
    await expect(page).toHaveURL('/me/bets')
    const views = page.getByRole('navigation', { name: 'Bet views' })
    await expect(views.getByRole('link', { name: 'Open' })).toHaveAttribute('aria-current', 'page')
    await expect(row(held)).toContainText('YES')
    await expect(row(latest)).toContainText('Spent')
    await expect(row(latest)).toContainText('Profit')
    await fitsViewport(page)
    await page.getByRole('searchbox', { name: 'Search my bets' }).fill('volunteers')
    await expect(row(held)).toHaveCount(0)
    await row(latest).getByRole('button', { name: 'View bets' }).click()
    await expect(row(latest).getByRole('button', { name: 'Hide bets' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
    await fitsViewport(page)
    // A buy offer well below the current price should wait for a match.
    const order = await page.request.post('/api/v0/bet', {
      data: { contractId: later.id, outcome: 'YES', amount: 10, limitProb: 0.1 },
    })
    expect(order.ok(), await order.text()).toBe(true)
    const settled = await author.request.post('/api/v0/market/' + held.id + '/resolve', {
      data: { outcome: 'YES' },
    })
    expect(settled.ok(), await settled.text()).toBe(true)
    for (const label of ['Orders', 'Created', 'Settled']) {
      const link = views.getByRole('link', { name: label })
      await link.click()
      await expect(link).toHaveAttribute('aria-current', 'page')
      await expect(page).toHaveURL('/me/bets?tab=' + label.toLowerCase())
      if (label === 'Orders') {
        await row(later).getByRole('button', { name: 'Cancel limit order' }).click()
        await row(later).getByRole('button', { name: 'Confirm cancellation' }).click()
        await expect(row(later)).toHaveCount(0)
        await expect(page.getByText('Limit order cancelled', { exact: true })).toBeVisible()
      }
      if (label === 'Settled') {
        await expect(row(held)).toContainText('Payout')
        await expect(row(latest)).toHaveCount(0)
      }
      await fitsViewport(page)
    }
    expect(errors).toEqual([])
  } finally {
    await author.close()
  }
})

test('explains a simulated bet and restores a saved multiple-choice market on a phone', async ({
  page,
}) => {
  await signIn(page, 'learning')
  await join(page, 'learning')
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/calculator')
  await expect(page).toHaveURL(/\/how-it-works#simulator$/)
  const amount = page.getByLabel('Bet amount', { exact: true })
  await expect(amount).toHaveValue('10')
  await amount.fill('0')
  await expect(page.getByText(/Enter a bet amount greater than zero/)).toBeVisible()
  await expect(page.getByRole('main')).not.toContainText(/NaN|Infinity/)
  await page.getByRole('button', { name: 'Reset', exact: true }).click()
  await expect(amount).toHaveValue('10')
  await page.getByRole('button', { name: 'Apply to simulation' }).click()
  await expect(page.getByText(/The next preview starts/)).toBeVisible()
  await fitsViewport(page)
  await page.goto('/create')
  const question = 'Which book will we read next?'
  await page.getByPlaceholder("What's your question?").fill(question)
  const choice = page.getByRole('radio', { name: 'Multiple choice', exact: true })
  await choice.check()
  await expect
    .poll(() =>
      choice.evaluate((input) => {
        const style = getComputedStyle(input)
        return style.backgroundColor === style.color
      })
    )
    .toBe(true)
  const answer = (n: number) => page.getByRole('textbox', { name: 'Answer ' + n, exact: true })
  await answer(1).fill('Emma')
  await answer(2).fill('Persuasion')
  await page.getByRole('button', { name: 'Add answer', exact: true }).click()
  await answer(3).fill('Northanger Abbey')
  await fitsViewport(page)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Draft saved', { exact: true })).toBeVisible()
  await page.goto('/me/bets?tab=created')
  const draft = page.getByRole('link', { name: question, exact: true })
  await expect(draft).toHaveAttribute('href', /^\/create\?draft=/)
  await draft.click()
  await page.getByRole('button', { name: 'Open draft', exact: true }).click()
  await expect(choice).toBeChecked()
  await expect(answer(3)).toHaveValue('Northanger Abbey')
  await fitsViewport(page)
  // A draft saved after the list was read opens from My bets without a reload.
  const second = 'Which park should we picnic in?'
  await page.getByPlaceholder("What's your question?").fill(second)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByText('Draft saved', { exact: true }).first()).toBeVisible()
  await page.getByPlaceholder("What's your question?").fill('Unsaved question')
  await page.getByRole('link', { name: 'My bets' }).first().click()
  await expect(page).toHaveURL(/\/me\/bets/)
  await page
    .getByRole('navigation', { name: 'Bet views' })
    .getByRole('link', { name: 'Created' })
    .click()
  await page.getByRole('link', { name: second, exact: true }).click()
  await page.getByRole('button', { name: 'Open draft', exact: true }).click()
  await expect(page.getByPlaceholder("What's your question?")).toHaveValue(second)
  await expect(page.getByText('That draft is no longer available.')).toHaveCount(0)

  const result = await page.request.post('/api/v0/manalink', { data: { amount: 10, maxUses: 1 } })
  expect(result.ok(), await result.text()).toBe(true)
  const { slug } = await result.json()
  await page.goto('/link/' + slug)
  await expect(page.getByText(/can’t claim it yourself/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Claim/ })).toHaveCount(0)
})

test('Drafts hides old rows during refresh and retries a linked draft after a failed read', async ({
  page,
}) => {
  await signIn(page, 'draft-refresh')
  await join(page, 'draft-refresh')
  const question = 'A draft saved from another device'
  const save = async () => {
    const response = await page.request.post('/api/v0/save-market-draft', {
      data: {
        data: {
          question,
          outcomeType: 'BINARY',
          visibility: 'public',
          selectedGroups: [],
          savedAt: Date.now(),
        },
      },
    })
    expect(response.ok()).toBe(true)
    return (await response.json()).id as number
  }
  const oldId = await save()
  await page.goto('/create')
  const drafts = page.getByRole('button', { name: 'Drafts', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Drafts' })
  await drafts.click()
  await expect(dialog.getByRole('heading', { name: question })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  const deleted = await page.request.post('/api/v0/delete-market-draft', { data: { id: oldId } })
  expect(deleted.ok()).toBe(true)

  const draftList = (url: URL) => url.pathname === '/api/v0/get-market-drafts'
  let finishRead!: () => void
  const waiting = new Promise<void>((resolve) => {
    finishRead = resolve
  })
  await page.route(draftList, async (route) => {
    await waiting
    await route.continue()
  })
  try {
    await drafts.click()
    await expect(dialog.getByText('Loading drafts…')).toBeVisible()
    await expect(dialog.getByRole('heading', { name: question })).toHaveCount(0)
  } finally {
    finishRead()
  }
  await expect(dialog.getByText(/No saved drafts yet/)).toBeVisible()
  await page.unroute(draftList)

  const id = await save()
  await page.route(
    draftList,
    (route) => route.fulfill({ status: 503, json: { message: 'Unavailable' } }),
    { times: 1 }
  )
  await page.goto('/create?draft=' + id)
  await expect(dialog.getByText(/Couldn’t load your drafts/)).toBeVisible()
  await expect(page).toHaveURL(new RegExp('draft=' + id + '$'))
  await dialog.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByPlaceholder("What's your question?")).toHaveValue(question)
  await expect(page).toHaveURL(/\/create$/)
})
