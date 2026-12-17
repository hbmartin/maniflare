import { expect, test, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

// How it works (Stage 5, decision Q30): its sections and their anchors, the
// Bet simulator, and the links to them from the bet dialog and from Markets.

const SECTIONS = [
  ['markets', 'Markets'],
  ['chance', 'Chance and calibration'],
  ['betting', 'Betting'],
  ['closing', 'Closing and resolution'],
  ['mana', 'Your mana'],
  ['rewards', 'Quests, streaks and leagues'],
  ['advanced', 'Limit orders and loans'],
] as const

// The phone header's height: a section's heading must land below it.
const PHONE_HEADER = 56

async function landsBelowHeader(page: Page, title: string, level: 2 | 3 = 2) {
  const heading = page.getByRole('heading', { level, name: title, exact: true })
  await expect(heading).toBeInViewport()
  await expect
    .poll(async () => (await heading.boundingBox())!.y)
    .toBeGreaterThanOrEqual(PHONE_HEADER)
}

test('each section has an anchor, and its links scroll to it', async ({ page }) => {
  await signIn(page, 'learn-reader')
  await join(page, 'learn-reader')
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/how-it-works')
  await expect(page.getByRole('heading', { level: 1, name: 'How it works' })).toBeVisible()
  await expect(page).toHaveTitle(/^How it works/)

  const contents = page.getByRole('navigation', { name: 'On this page' })
  await expect(contents.getByRole('link')).toHaveText(SECTIONS.map(([, title]) => title))
  for (const [id, title] of SECTIONS) {
    await test.step(title, async () => {
      const section = page.getByRole('region', { name: title, exact: true })
      await expect(section).toHaveAttribute('id', id)
      const heading = section.getByRole('heading', { level: 2, name: title, exact: true })
      await expect(heading.getByRole('link')).toHaveAttribute('href', '#' + id)
      await page.evaluate(() => window.scrollTo(0, 0))
      await contents.getByRole('link', { name: title, exact: true }).click()
      await expect(page).toHaveURL(new RegExp(`/how-it-works#${id}$`))
      await landsBelowHeader(page, title)
    })
  }

  await test.step('a heading links to its own section', async () => {
    const heading = page.getByRole('heading', { level: 2, name: 'Your mana', exact: true })
    await heading.getByRole('link').click()
    await expect(page).toHaveURL(/\/how-it-works#mana$/)
    // Mary's example ends with her two numbers.
    const mana = page.getByRole('region', { name: 'Your mana', exact: true })
    await expect(mana).toContainText('Mary won +Ṁ200 on her bet')
    await expect(mana).toContainText('Her total gain, +Ṁ250')
  })

  await test.step('opening an anchor’s address lands on it', async () => {
    await page.goto('/how-it-works#closing')
    await landsBelowHeader(page, 'Closing and resolution')
  })
  expect(errors).toEqual([])
})

test('the simulator gives a result, and /calculator opens it', async ({ page }) => {
  await signIn(page, 'learn-simulator')
  await join(page, 'learn-simulator')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/calculator')
  await expect(page).toHaveURL(/\/how-it-works#simulator$/)
  await landsBelowHeader(page, 'Bet simulator', 3)

  const simulator = page.getByRole('region', { name: 'Bet simulator', exact: true })
  // The result reads "50% → 55%", with "to" for screen readers.
  const chances = async () => {
    const [, before, after] = /(\d+)% →to (\d+)%/.exec((await simulator.textContent()) ?? '') ?? []
    return [Number(before), Number(after)]
  }
  await expect.poll(chances).toEqual([50, 55])

  await simulator.getByLabel('Bet amount', { exact: true }).fill('100')
  await expect.poll(async () => (await chances())[1]).toBeGreaterThan(55)
  await expect(simulator).toContainText('Profit if correct')

  await simulator.getByRole('radio', { name: 'No', exact: true }).check()
  await expect.poll(async () => (await chances())[1]).toBeLessThan(50)
  const [, applied] = await chances()

  await simulator.getByRole('button', { name: 'Apply to simulation' }).click()
  await expect(simulator.getByRole('status')).toHaveText(
    `Applied. The next preview starts at ${applied}%.`
  )
  // The applied bet's result is where the next preview starts.
  await expect.poll(async () => (await chances())[0]).toBe(applied)
  await expect(simulator).not.toContainText(/NaN|Infinity/)
})

test('the bet dialog and Reading a chance link to their sections', async ({ page }) => {
  await signIn(page, 'learn-bettor')
  await join(page, 'learn-bettor')
  const response = await page.request.post('/api/v0/market', {
    data: {
      question: 'Will the reading group finish its book by Friday?',
      outcomeType: 'BINARY',
      initialProb: 50,
      closeTime: Date.now() + 7 * 86_400_000,
      liquidityTier: 100,
    },
  })
  expect(response.ok(), await response.text()).toBe(true)
  const { url } = await response.json()
  await page.setViewportSize({ width: 390, height: 844 })

  await test.step('the bet dialog opens the simulator', async () => {
    await page.goto(new URL(url, 'http://localhost').pathname)
    await page.getByRole('button', { name: 'Bet YES', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: /^Bet on Will the reading group/ })
    await dialog.getByRole('link', { name: 'Try the simulator' }).click()
    await expect(page).toHaveURL(/\/how-it-works#simulator$/)
    await expect(dialog).toHaveCount(0)
    await landsBelowHeader(page, 'Bet simulator', 3)
  })

  await test.step('Reading a chance opens Chance and calibration', async () => {
    await page.goto('/')
    await page.getByRole('button', { name: 'About Reading a chance' }).click()
    const note = page.getByRole('dialog', { name: 'Reading a chance' })
    await note.getByRole('link', { name: 'Learn more about chances' }).click()
    await expect(page).toHaveURL(/\/how-it-works#chance$/)
    await landsBelowHeader(page, 'Chance and calibration')
  })
})
