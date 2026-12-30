import { expect, test, type Browser, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

// The market chart (Stage 4, Q16 and Q35): one chart for yes/no and multiple
// choice markets, whose lines are in the server's HTML, ending at the chance
// the page shows. The drawn chart takes over once its script loads.

const DAY = 86_400_000

async function create(page: Page, question: string, choices?: Record<string, number>) {
  const result = await page.request.post('/api/v0/market', {
    data: {
      question,
      closeTime: Date.now() + 7 * DAY,
      liquidityTier: 100,
      description: 'We will use the published results.',
      ...(choices
        ? {
            outcomeType: 'MULTIPLE_CHOICE',
            answers: Object.keys(choices),
            answerProbs: Object.values(choices),
            shouldAnswersSumToOne: true,
            addAnswersMode: 'DISABLED',
          }
        : { outcomeType: 'BINARY', initialProb: 40 }),
    },
  })
  expect(result.ok(), await result.text()).toBe(true)
  const { id, url } = await result.json()
  return { id: id as string, path: new URL(url, 'http://localhost').pathname }
}

async function bet(page: Page, contractId: string, data: Record<string, unknown>) {
  const response = await page.request.post('/api/v0/bet', { data: { contractId, ...data } })
  expect(response.ok(), await response.text()).toBe(true)
}

// A page for the same Member with JavaScript turned off: what the server sent.
async function withoutScript(browser: Browser, baseURL: string | undefined, page: Page) {
  const context = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    storageState: { cookies: await page.context().cookies(), origins: [] },
  })
  return { context, page: await context.newPage() }
}

// The last chance a server-rendered line reaches, from its path in a
// 1000-unit square with 0% at the bottom.
const lastChance = (d: string) => {
  const y = Number(d.match(/V([\d.]+)$/)?.[1])
  return 1 - y / 1000
}

test('a yes/no chart is in the server HTML, runs to now and ends at the shown chance', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, 'chart')
  await join(page, 'chart')
  const market = await create(page, 'Will the river freeze over this winter?')
  await bet(page, market.id, { outcome: 'YES', amount: 30 })
  await bet(page, market.id, { outcome: 'NO', amount: 10 })

  const plain = await withoutScript(browser, baseURL, page)
  try {
    await plain.page.goto(market.path)
    const line = plain.page.locator('[data-chart-lines] path[data-line="YES"]')
    await expect(line).toHaveCount(1)
    await expect(line).toBeVisible()
    const d = (await line.getAttribute('d')) ?? ''
    // A step line from the market's opening to now: the right edge.
    expect(d).toMatch(/^M0 [\d.]+(H[\d.]+V[\d.]+)+$/)
    expect(d).toContain('H1000V')

    const shown = (await line.getAttribute('data-chance')) ?? ''
    expect(shown).toMatch(/^\d+%$/)
    // The chance the page shows, next to its label.
    const chance = plain.page.locator('span', { hasText: /^chance of Yes/ }).locator('xpath=..')
    await expect(chance.getByText(shown, { exact: true })).toBeVisible()
    expect(Math.abs(lastChance(d) - parseFloat(shown) / 100)).toBeLessThan(0.006)
    // The figures for screen readers come with it.
    await expect(plain.page.locator('table.sr-only caption')).toHaveText('Chance history')
  } finally {
    await plain.context.close()
  }

  // With script, the drawn chart takes over in the same box, moving nothing
  // in it.
  await page.goto(market.path)
  const box = page.getByRole('img', { name: /^Yes · / })
  await expect(page.locator('[data-chart-lines]')).toBeHidden()
  await expect(
    box.locator('svg:not([data-chart-lines]) path[stroke="currentColor"]').first()
  ).toBeVisible()
  const shifted = await box.evaluate(
    (chart) =>
      new Promise<number>((resolve) => {
        let total = 0
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & {
            value: number
            sources?: { node?: Node }[]
          })[]) {
            if (entry.sources?.some((s) => s.node && chart.contains(s.node))) total += entry.value
          }
        }).observe({ type: 'layout-shift', buffered: true })
        setTimeout(() => resolve(total), 200)
      })
  )
  expect(shifted).toBe(0)

  // Picking 1W fetches that week's bets and draws them.
  const range = page.getByRole('radiogroup', { name: 'Chart range' })
  await expect(range.getByRole('radio', { name: 'All', exact: true })).toBeChecked()
  const fetched = page.waitForResponse((r) => r.url().includes('/bet-points') && r.ok())
  await range.getByRole('radio', { name: '1W', exact: true }).click()
  await fetched
  await expect(range.getByRole('radio', { name: '1W', exact: true })).toBeChecked()
  await expect(page.locator('figure', { has: box })).toHaveAttribute('aria-busy', 'false')
  await expect(
    box.locator('svg:not([data-chart-lines]) path[stroke="currentColor"]').first()
  ).toBeVisible()
  // No Explore toggle and no watermark.
  await expect(page.getByRole('button', { name: 'Explore chart' })).toHaveCount(0)
  await expect(box.getByText('E2E MARKETS')).toHaveCount(0)
})

test('before its first bet a chart is a short level line, with no range or tools', async ({
  page,
}) => {
  await signIn(page, 'chart-empty')
  await join(page, 'chart-empty')
  const market = await create(page, 'Will the lake be warm enough to swim in by June?')
  await page.goto(market.path)
  const chart = page.getByRole('region', { name: 'Chance over time' })
  const box = chart.getByRole('img', { name: /^Yes · / })
  const range = chart.getByRole('radiogroup', { name: 'Chart range' })

  await expect(box).toHaveAccessibleName('Yes · 40%')
  await expect(chart.getByText('No bets yet', { exact: true })).toBeVisible()
  // The server's line is the whole chart: no drawn chart takes over. A level
  // line has no height of its own to be seen by, so read where it runs.
  const lines = box.locator('svg[data-chart-lines]')
  await expect(lines).toBeVisible()
  await expect(lines.locator('path[data-line="YES"]')).toHaveAttribute('d', /^M0 600H1000(V600)?$/)
  await expect(box.locator('svg:not([data-chart-lines])')).toHaveCount(0)
  await expect(range).toHaveCount(0)
  await expect(chart.getByRole('button')).toHaveCount(0)
  expect((await box.boundingBox())!.height).toBeLessThanOrEqual(130)

  // The first bet brings the full chart and its controls, and the tabs below
  // it. A comment being written as it lands keeps its words and the caret.
  await page.locator('#discussion').scrollIntoViewIfNeeded()
  await page.getByRole('button', { name: 'Write the first comment' }).click()
  const comment = page.getByRole('combobox', { name: 'Comment', exact: true })
  await comment.pressSequentially('It was warm by May last year')
  await bet(page, market.id, { outcome: 'YES', amount: 30 })
  await expect(page.getByRole('tab', { name: /^Bets/ })).toBeVisible()
  await expect(range).toBeVisible()
  await expect(comment).toBeFocused()
  await expect(comment).toHaveText('It was warm by May last year')

  await page.reload()
  await expect(range).toBeVisible()
  await expect(chart.getByRole('button', { name: 'Graph member positions' })).toBeVisible()
  await expect(chart.getByText('No bets yet', { exact: true })).toHaveCount(0)
  expect((await box.boundingBox())!.height).toBeGreaterThanOrEqual(200)
})

test('a multiple choice chart draws one line per answer, in palette order', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, 'chart-choice')
  await join(page, 'chart-choice')
  const choices = { Owls: 15, Otters: 55, Foxes: 30 }
  const market = await create(page, 'Which team will win the relay?', choices)
  const plain = await withoutScript(browser, baseURL, page)
  try {
    await plain.page.goto(market.path)
    const lines = plain.page.locator('[data-chart-lines] path[data-line]')
    await expect(lines).toHaveCount(3)
    // The legend lists the answers in the order they were added, which is the
    // palette's, not by chance.
    const legend = plain.page
      .locator('figure', { has: plain.page.locator('[data-chart-lines]') })
      .locator('figcaption li')
    await expect(legend.locator('span[title]')).toHaveText(Object.keys(choices))

    // Each line is its answer's colour, and no two share one.
    const strokes = await lines.evaluateAll((paths) => paths.map((p) => getComputedStyle(p).stroke))
    const dots = await legend.evaluateAll((items) =>
      items.map((li) => getComputedStyle(li.querySelector('span')!).backgroundColor)
    )
    expect(strokes).toEqual(dots)
    expect(new Set(strokes).size).toBe(3)
  } finally {
    await plain.context.close()
  }

  // The page comes with lines for six answers. Before the first bet no drawn
  // chart fetches another's, so one picked from the list gets its opening line.
  const trees = { Ash: 30, Birch: 20, Cedar: 15, Elm: 12, Fir: 10, Oak: 8, Yew: 5 }
  const many = await create(page, 'Which tree comes into leaf first?', trees)
  await page.goto(many.path)
  const chart = page.getByRole('region', { name: 'Chance over time' })
  const lines = chart.locator('[data-chart-lines] path[data-line]')
  const legend = chart.locator('figcaption li span[title]')
  await expect(chart.getByText('No bets yet', { exact: true })).toBeVisible()
  await expect(legend).toHaveText(['Ash', 'Birch', 'Cedar', 'Elm', 'Fir', 'Oak'])
  await page.getByRole('button', { name: 'Chart Yew', exact: true }).click()
  await expect(legend).toHaveText(['Yew'])
  await expect(lines).toHaveCount(1)
  await expect(lines).toHaveAttribute('data-chance', '5%')
  await expect(chart.getByRole('img', { name: 'Yew · 5%' })).toBeVisible()

  // An answer added while the page is open starts where the chart ends: there
  // is no length of line to draw yet, so a dot marks where it stands.
  const created = await page.request.post('/api/v0/market', {
    data: {
      question: 'Which bulbs will come up this spring?',
      outcomeType: 'MULTIPLE_CHOICE',
      answers: ['Crocus', 'Tulip'],
      shouldAnswersSumToOne: false,
      addAnswersMode: 'ANYONE',
      closeTime: Date.now() + 7 * DAY,
      liquidityTier: 100,
      description: 'We will look in the garden.',
    },
  })
  expect(created.ok(), await created.text()).toBe(true)
  const bulbs = await created.json()
  await page.goto(new URL(bulbs.url, 'http://localhost').pathname)
  await expect(legend).toHaveText(['Crocus', 'Tulip'])
  await expect(chart.locator('[data-point]')).toHaveCount(0)
  const added = await page.request.post(`/api/v0/market/${bulbs.id}/answer`, {
    data: { text: 'Daffodil' },
  })
  expect(added.ok(), await added.text()).toBe(true)
  await expect(legend).toHaveText(['Crocus', 'Tulip', 'Daffodil'])
  const dot = chart.locator('[data-point]')
  await expect(dot).toHaveCount(1)
  await expect(dot).toBeVisible()
  // At the plot's right edge, where the other answers' lines end.
  const plot = (await chart.locator('svg[data-chart-lines]').boundingBox())!
  const mark = (await dot.boundingBox())!
  expect(Math.abs(mark.x + mark.width / 2 - (plot.x + plot.width))).toBeLessThanOrEqual(1)
  expect(mark.y + mark.height / 2).toBeGreaterThan(plot.y)
  expect(mark.y + mark.height / 2).toBeLessThan(plot.y + plot.height)
})
