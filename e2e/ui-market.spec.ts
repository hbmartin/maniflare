import { expect, test, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

const DAY = 86_400_000
// Long enough to wrap past two lines on a phone.
const rules =
  'Resolves YES if the community garden opens to the public before the deadline, as announced ' +
  'on its noticeboard or website. A soft opening for volunteers does not count. If the opening ' +
  'is postponed past the deadline, this resolves NO. Photos posted by members count as evidence ' +
  'when the official announcement is late.'

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post(path, { data })
  expect(response.ok(), await response.text()).toBe(true)
  return response.json()
}

async function create(page: Page, question: string) {
  const { id, url } = await post(page, '/api/v0/market', {
    question,
    outcomeType: 'BINARY',
    initialProb: 50,
    closeTime: Date.now() + 7 * DAY,
    liquidityTier: 100,
    descriptionJson: JSON.stringify({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: rules }] }],
    }),
  })
  return { id: id as string, path: new URL(url, 'http://localhost').pathname }
}

test('the market page: your position, Follow, comments and the rules', async ({
  page,
  browser,
  baseURL,
}) => {
  const author = await browser.newPage({ baseURL })
  try {
    await signIn(author, 'market-author')
    await join(author, 'market-author')
    await signIn(page, 'market-bettor')
    await join(page, 'market-bettor')
    const market = await create(author, 'Will the community garden open by spring?')

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(market.path)
    await expect(page.getByRole('button', { name: 'Bet YES', exact: true })).toBeVisible()
    // No Position yet, so no card.
    await expect(page.getByRole('region', { name: 'Your position' })).toHaveCount(0)

    await test.step('the rules fold to two lines on a phone, with More', async () => {
      const more = page.getByRole('button', { name: 'More', exact: true })
      await expect(more).toHaveAttribute('aria-expanded', 'false')
      await more.click()
      await expect(page.getByRole('button', { name: 'Less', exact: true })).toHaveAttribute(
        'aria-expanded',
        'true'
      )
    })

    await test.step('the Comments tab shows its count and prompts for the first', async () => {
      await expect(page.getByRole('tab', { name: 'Comments 0', exact: true })).toBeVisible()
      await expect(page.getByText('No comments yet')).toBeVisible()
      await page.getByRole('button', { name: 'Write the first comment' }).click()
      await expect(page.locator('.ProseMirror[contenteditable="true"]')).toBeFocused()
      await post(author, '/api/v0/comment', {
        contractId: market.id,
        markdown: 'The beds are planted already',
      })
      await page.reload()
      await expect(page.getByRole('tab', { name: 'Comments 1', exact: true })).toBeVisible()
    })

    await test.step('Follow saves the market and toggles back', async () => {
      const follow = page.getByRole('button', { name: 'Follow market' })
      await expect(follow).toHaveAttribute('aria-pressed', 'false')
      await follow.click()
      // The first follow explains what following does.
      const about = page.getByRole('dialog', { name: 'Following this market' })
      // Its element has no box of its own (only fixed layers): check its heading.
      await expect(about.getByRole('heading', { name: 'Following this market' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(about).toBeHidden()
      const unfollow = page.getByRole('button', { name: 'Unfollow market' })
      await expect(unfollow).toHaveAttribute('aria-pressed', 'true')
      await expect(unfollow).toContainText('Following')
      await unfollow.click()
      await expect(page.getByRole('button', { name: 'Follow market' })).toHaveAttribute(
        'aria-pressed',
        'false'
      )
      // The heart sits beside Follow, as a reaction.
      await expect(page.getByRole('button', { name: /Like this market/ })).toBeVisible()
    })

    await test.step('a bet brings the position card, with its four figures', async () => {
      await post(page, '/api/v0/bet', { contractId: market.id, outcome: 'YES', amount: 20 })
      await page.reload()
      const card = page.getByRole('region', { name: 'Your position' })
      await expect(card).toBeVisible()
      await expect(card.getByText(/^You hold [\d.]+ YES shares\./)).toBeVisible()
      // Each figure's term, which may hold an info button after its label.
      for (const figure of ['Value now', 'Payout if YES', 'Spent', 'Profit']) {
        await expect(
          card.getByRole('term').filter({ hasText: new RegExp(`^${figure}`) })
        ).toBeVisible()
      }
      await expect(card).toContainText('Ṁ20')
      await expect(card.getByRole('button', { name: 'Sell' })).toBeVisible()
      await card.getByRole('button', { name: 'Your bets' }).click()
      await expect(card.getByRole('button', { name: 'Hide your bets' })).toBeVisible()
    })

    await test.step('without API bets, the Bets tab has no API filter', async () => {
      await page.getByRole('tab', { name: /^Bets/ }).click()
      await expect(page.getByRole('switch', { name: 'Hide API bets' })).toHaveCount(0)
    })
  } finally {
    await author.close()
  }
})

test('a resolved market shows its results in place of the bet buttons', async ({
  page,
  browser,
  baseURL,
}) => {
  const author = await browser.newPage({ baseURL })
  const late = await browser.newPage({ baseURL })
  try {
    await signIn(author, 'market-resolver')
    await join(author, 'market-resolver')
    await signIn(page, 'market-caller')
    const caller = await join(page, 'market-caller')
    await signIn(late, 'market-latecomer')
    await join(late, 'market-latecomer')
    const market = await create(author, 'Will the garden harvest top 50 kilos?')

    // The caller bets on the winning side first, at 50%; the latecomer bets
    // against it, then the market resolves YES.
    await post(page, '/api/v0/bet', { contractId: market.id, outcome: 'YES', amount: 20 })
    await post(late, '/api/v0/bet', { contractId: market.id, outcome: 'NO', amount: 20 })
    await post(author, `/api/v0/market/${market.id}/resolve`, { outcome: 'YES' })

    await page.goto(market.path)
    const results = page.getByRole('region', { name: /^Resolved/ })
    await expect(results).toBeVisible()
    // The results hold the market's chart, under a heading of its own.
    await expect(results.getByRole('heading', { level: 2, name: /^Resolved/ })).toHaveText(
      /Resolved\s*YES/
    )
    await expect(page.getByRole('button', { name: 'Bet YES', exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Bet NO', exact: true })).toHaveCount(0)

    // The caller is both the first caller and the biggest winner.
    await expect(results.getByRole('heading', { name: 'First caller' })).toBeVisible()
    await expect(results.getByText(/bet YES at 50%/)).toBeVisible()
    await expect(results.getByRole('heading', { name: 'Biggest winner' })).toBeVisible()
    await expect(results.locator(`a[href="/${caller.username}"]`)).not.toHaveCount(0)

    const yours = results.locator('[data-result]')
    await expect(yours).toHaveAttribute('data-result', 'won')
    await expect(yours.getByText(/^You won Ṁ\d+/)).toBeVisible()
    // The results card takes the place of the position card.
    await expect(page.getByRole('region', { name: 'Your position' })).toHaveCount(0)
  } finally {
    await author.close()
    await late.close()
  }
})
