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
      descriptionJson: JSON.stringify({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: rule }] }],
      }),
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

    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.setViewportSize({ width: 390, height: 844 })
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
    await page.goto('/home')
    await expect(page.getByRole('heading', { level: 1, name: 'Markets' })).toBeVisible()
    const rows = page.locator('li[data-market-id]')
    const row = (market: { question: string }) => rows.filter({ hasText: market.question })
    for (const [index, market] of [latest, team, held, first, later].entries()) {
      const item = rows.nth(index)
      await expect(item).toHaveAttribute('data-market-id', market.id)
      await expect(item.getByRole('link')).toHaveAttribute('href', market.path)
      await expect(item.getByRole('link')).toContainText(market.question)
      await expect(item.getByRole('button')).toHaveCount(0)
    }
    await expect(row(held)).toContainText('You hold shares')
    await expect(row(latest)).toContainText('65%')
    await expect(row(team)).toContainText(/Otters\s*55%\s*Foxes\s*30%/)
    await expect(row(team)).not.toContainText('Owls')
    await fitsViewport(page)
    await page.evaluate(() => document.fonts.ready)
    const bar = page.getByRole('navigation', { name: 'Bottom navigation' })
    const fourth = (await rows.nth(3).boundingBox())!
    expect(fourth.y + fourth.height).toBeLessThanOrEqual((await bar.boundingBox())!.y)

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
    const search = page.getByRole('searchbox', { name: 'Search markets' })
    await search.fill('record')
    await expect(rows).toHaveCount(1)
    await expect(row(held)).toBeVisible()
    await search.fill('')
    await expect(row(team)).toBeVisible()

    await row(team).getByRole('link').press('Enter')
    await expect(page).toHaveURL(team.path)
    await expect(page.getByRole('heading', { level: 1, name: team.question })).toBeVisible()
    await expect(page.getByText(rule)).toBeVisible()
    for (const name of ['Otters', 'Foxes', 'Owls']) {
      await expect(page.getByRole('button', { name: 'Bet Yes on ' + name })).toBeVisible()
    }
    await fitsViewport(page)
    await page.goBack()
    await expect(following).toHaveAttribute('aria-pressed', 'true')
    await expect(rows).toHaveCount(2)

    await page.emulateMedia({ colorScheme: 'dark' })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await row(latest).getByText('65%', { exact: true }).click()
    await expect(page).toHaveURL(latest.path)
    await expect(page.getByRole('heading', { level: 1, name: latest.question })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'How this resolves' })).toBeVisible()
    await expect(page.getByText(rule)).toBeVisible()
    const yes = page.getByRole('button', { name: 'Bet YES', exact: true })
    await yes.press('Enter')
    const ticket = page.getByRole('dialog')
    await ticket.getByRole('textbox', { name: 'Bet amount' }).fill('10')
    await expect(ticket.getByRole('button', { name: /^Bet .*10 on YES/i })).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(ticket).toBeHidden()
    await expect(yes).toBeFocused()
    await fitsViewport(page)
    expect(errors).toEqual([])
  } finally {
    await author.close()
  }
})
