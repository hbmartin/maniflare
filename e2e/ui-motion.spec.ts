import { expect, test, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

// Stage 5's motion (decision Q34): a win celebrates once, with confetti; a
// loss gets a kind line; with reduced motion nothing moves and no canvas
// appears.

const DAY = 86_400_000

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post(path, { data })
  expect(response.ok(), await response.text()).toBe(true)
  return response.json()
}

/** CSS animations of the Club's motion running on the page. */
const motionAnimations = (page: Page) =>
  page.evaluate(
    () =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation instanceof CSSAnimation && animation.animationName.startsWith('motion-')
        ).length
  )

test('a win celebrates once; a loss and reduced motion stay still', async ({
  browser,
  baseURL,
}) => {
  const [author, winner, loser, calm] = await Promise.all(
    [0, 1, 2, 3].map(() => browser.newPage({ baseURL }))
  )
  try {
    await signIn(author, 'motion-author')
    await join(author, 'motion-author')
    await signIn(winner, 'motion-winner')
    await join(winner, 'motion-winner')
    await signIn(loser, 'motion-loser')
    await join(loser, 'motion-loser')
    await signIn(calm, 'motion-calm')
    await join(calm, 'motion-calm')

    const { id, url } = await post(author, '/api/v0/market', {
      question: 'Will the school play sell out on opening night?',
      outcomeType: 'BINARY',
      initialProb: 50,
      closeTime: Date.now() + 7 * DAY,
      liquidityTier: 100,
    })
    const path = new URL(url, 'http://localhost').pathname
    await post(winner, '/api/v0/bet', { contractId: id, outcome: 'YES', amount: 20 })
    await post(calm, '/api/v0/bet', { contractId: id, outcome: 'YES', amount: 20 })
    await post(loser, '/api/v0/bet', { contractId: id, outcome: 'NO', amount: 20 })
    await post(author, `/api/v0/market/${id}/resolve`, { outcome: 'YES' })

    await test.step('with reduced motion, a win shows no canvas and nothing moves', async () => {
      await calm.emulateMedia({ reducedMotion: 'reduce' })
      await calm.goto(path)
      const yours = calm.locator('[data-result]')
      await expect(yours).toHaveAttribute('data-result', 'won')
      await expect(yours.getByText(/^You won Ṁ\d+$/)).toBeVisible()
      // Time for a celebration to start, if one were coming.
      await calm.waitForTimeout(1500)
      await expect(calm.locator('canvas')).toHaveCount(0)
      expect(await motionAnimations(calm)).toBe(0)
      // The Balance in the sidebar would change at once, without rolling.
      const digit = calm.locator('.motion-digit').first()
      await expect(digit).toBeAttached()
      expect(
        await digit.evaluate((element) => getComputedStyle(element, '::after').transitionDuration)
      ).toBe('0s')
    })

    await test.step('with motion, a win throws confetti once and says "You won"', async () => {
      await winner.emulateMedia({ reducedMotion: 'no-preference' })
      await winner.goto(path)
      const yours = winner.locator('[data-result]')
      await expect(yours.getByText(/^You won Ṁ\d+$/)).toBeVisible()
      const confetti = winner.getByTestId('win-confetti')
      await expect(confetti).toHaveCount(1)
      await expect(confetti).toHaveCSS('position', 'fixed')
      await expect(confetti).toHaveCSS('pointer-events', 'none')
      // It clears away once the confetti has fallen.
      await expect(confetti).toHaveCount(0, { timeout: 10_000 })

      // Once: back on the market, the win shows without it.
      await winner.reload()
      await expect(yours.getByText(/^You won Ṁ\d+$/)).toBeVisible()
      await winner.waitForTimeout(1500)
      await expect(confetti).toHaveCount(0)
    })

    await test.step('a loss gets a kind line, and no canvas', async () => {
      await loser.emulateMedia({ reducedMotion: 'no-preference' })
      await loser.goto(path)
      const yours = loser.locator('[data-result]')
      await expect(yours).toHaveAttribute('data-result', 'lost')
      await expect(
        yours.getByText('Not this time. The next market is a fresh start.')
      ).toBeVisible()
      await expect(yours.getByText(/You won/)).toHaveCount(0)
      await loser.waitForTimeout(1500)
      await expect(loser.locator('canvas')).toHaveCount(0)
    })
  } finally {
    await Promise.all([author, winner, loser, calm].map((page) => page.close()))
  }
})
