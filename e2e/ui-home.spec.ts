import { expect, test, type Locator, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

const DAY = 86_400_000

async function create(
  page: Page,
  question: string,
  days: number,
  answers?: Record<string, number>
) {
  const result = await page.request.post('/api/v0/market', {
    data: {
      question,
      closeTime: Date.now() + days * DAY,
      liquidityTier: 100,
      ...(answers
        ? {
            outcomeType: 'MULTIPLE_CHOICE',
            answers: Object.keys(answers),
            answerProbs: Object.values(answers),
            shouldAnswersSumToOne: true,
            addAnswersMode: 'DISABLED',
          }
        : { outcomeType: 'BINARY', initialProb: 50 }),
    },
  })
  expect(result.ok(), await result.text()).toBe(true)
  const { id, url } = await result.json()
  return { id: id as string, path: new URL(url, 'http://localhost').pathname, question }
}

async function post(page: Page, path: string, data: object) {
  const response = await page.request.post(path, { data })
  expect(response.ok(), await response.text()).toBe(true)
}

/**
 * Scrolls a card's Chance behind the pinned tabs, and says which of the two
 * is on top there. Runs in the page.
 */
function paintedUnderControls(chance: HTMLElement | SVGElement) {
  const tabs = document.querySelector('[data-pinned]')
  if (!tabs) return 'no tabs'
  const middle = (element: Element) => {
    const { top, height } = element.getBoundingClientRect()
    return top + height / 2
  }
  // From the end of the list, where the tabs are pinned, back up to the Chance.
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
  window.scrollBy({ top: middle(chance) - middle(tabs), behavior: 'instant' })
  if (Math.abs(middle(chance) - middle(tabs)) > 2) return 'not lined up'
  // The Chance lets clicks through to its card's link, so ask for it.
  chance.style.pointerEvents = 'auto'
  const { left, width } = chance.getBoundingClientRect()
  const top = document.elementFromPoint(left + width / 2, middle(chance))
  chance.style.pointerEvents = ''
  return top?.closest('li[data-market-id]') ? 'card' : 'controls'
}

test('Home shows your line above the markets, and the club’s latest after five', async ({
  page,
  browser,
  baseURL,
}) => {
  const creatorPage = await browser.newPage({ baseURL })
  try {
    await signIn(creatorPage, 'home-creator')
    await join(creatorPage, 'home-creator')
    await signIn(page, 'home-bettor')
    await join(page, 'home-bettor')
    const waiting = await create(creatorPage, 'Will the bake sale raise enough?', 3)
    const settled = await create(creatorPage, 'Will the choir sing at noon?', 5)
    const soon = await create(creatorPage, 'Will the ferry run on Sunday?', 2)
    const unseen = await create(creatorPage, 'Will the library open late?', 10)
    const picks = await create(creatorPage, 'Which stall sells out first?', 8, {
      Bread: 40,
      Jam: 30,
      Honey: 20,
      Cheese: 10,
    })
    await post(page, '/api/v0/bet', { contractId: waiting.id, outcome: 'YES', amount: 10 })
    await post(page, '/api/v0/bet', { contractId: settled.id, outcome: 'YES', amount: 20 })
    await post(page, '/api/v0/bet', { contractId: soon.id, outcome: 'NO', amount: 15 })
    await post(page, '/api/v0/comment', { contractId: soon.id, content: 'The tide decides it' })
    await post(creatorPage, `/api/v0/market/${waiting.id}/close`, {})
    await post(creatorPage, `/api/v0/market/${settled.id}/resolve`, { outcome: 'YES' })

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    const rows = page.locator('li[data-market-id]')
    const row = (market: { question: string }) => rows.filter({ hasText: market.question })

    await test.step('your line and the checklist', async () => {
      const line = page.getByRole('region', { name: 'Your mana' })
      for (const label of ['Net worth', 'Today', 'This week']) {
        await expect(line.getByText(label, { exact: true })).toBeVisible()
      }
      await expect(line.getByRole('link', { name: /^Ṁ/ })).toHaveAttribute('href', '/me/bets')
      const checklist = page.getByRole('region', { name: 'Club initiation' })
      await expect(checklist).toContainText('Place a bet, done')
      await expect(checklist).toContainText('Create a market, to do')
      await expect(checklist).toContainText('quest bonus')

      // On a phone it starts folded, one row naming the next step, so the
      // first market shows above the bottom navigation with nothing folded
      // by hand.
      const toggle = checklist.getByRole('button', { name: /^Club initiation/ })
      await page.setViewportSize({ width: 390, height: 664 })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(toggle).toContainText('Next: create a market')
      await expect(checklist.getByText('Place a bet, done')).toBeHidden()
      const firstLink = rows.first().getByRole('link').first()
      await expect(firstLink).toBeInViewport()
      const bottomNav = page.getByRole('navigation', { name: 'Bottom navigation' })
      const linkBox = await firstLink.boundingBox()
      const navBox = await bottomNav.boundingBox()
      expect(linkBox!.y + linkBox!.height).toBeLessThanOrEqual(navBox!.y)
      // Opened, it stays open, and folded again it stays folded: the server
      // renders it as left from then on.
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(checklist.getByText('Place a bet, done')).toBeVisible()
      await page.reload()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(rows.first()).toBeInViewport()
      const rendered = await browser.newContext({
        baseURL,
        storageState: await page.context().storageState(),
        javaScriptEnabled: false,
      })
      try {
        const document = await rendered.newPage()
        await document.goto('/')
        const served = document.getByRole('button', { name: /^Club initiation/ })
        await expect(served).toHaveAttribute('aria-expanded', 'false')
        await expect(served).toContainText('Next: create a market')
      } finally {
        await rendered.close()
      }
      await page.reload()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(rows.first()).toBeInViewport()
      await page.setViewportSize({ width: 390, height: 844 })
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await checklist.getByRole('button', { name: 'Dismiss club initiation' }).click()
      await expect(checklist).toBeHidden()
      await page.reload()
      await expect(line.getByText('Net worth', { exact: true })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Club initiation' })).toHaveCount(0)
    })

    await test.step('someone else’s closed market asks nothing of a Member', async () => {
      await expect(page.getByRole('link', { name: /on your call\.$/ })).toHaveCount(0)
    })

    await test.step('the club’s latest follows the fifth market and links to the rest', async () => {
      const latest = page.getByRole('region', { name: 'Latest in the club' })
      await expect(latest.getByRole('listitem')).toHaveCount(3)
      const above = await latest.evaluate(
        (section) =>
          Array.from(document.querySelectorAll('li[data-market-id]')).filter(
            (row) => row.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING
          ).length
      )
      expect(above).toBe(Math.min(5, await rows.count()))
      await expect(latest.getByRole('link', { name: 'See all club activity' })).toHaveAttribute(
        'href',
        '/club'
      )
    })

    await test.step('rows show traders’ faces, comments, positions and what’s new', async () => {
      await expect(row(soon)).toContainText(/Latest: \S+/)
      await expect(row(soon)).toContainText('1 comment')
      await expect(row(soon)).toContainText(/You hold Ṁ\d+ NO · \S*Ṁ\d+/)
      await expect(row(soon)).toContainText(/Closes in/)
      await expect(row(unseen).locator('[data-new-to-you]')).toHaveCount(1)
      await expect(row(unseen)).toContainText('New to you')
      await expect(row(picks)).toContainText(/Bread\s*40%\s*Jam\s*30%\s*\+2 more/)
      for (const item of await rows.all()) await expect(item.getByRole('link')).toHaveCount(1)
      // The faces keep clear of the trader count beside them.
      const gap = await row(soon)
        .getByText(/^Latest:/)
        .evaluate((latest) => {
          const lastFace = latest.previousElementSibling!.lastElementChild!
          const count = document.createRange()
          count.selectNode(latest.nextSibling!)
          return count.getBoundingClientRect().left - lastFace.getBoundingClientRect().right
        })
      expect(gap).toBeGreaterThanOrEqual(4)
    })

    await test.step('the pinned controls cover a Chance that scrolls under them', async () => {
      const chance = row(unseen).locator('.market-chance')
      // Short, so the list has room to scroll.
      for (const width of [390, 1024]) {
        await page.setViewportSize({ width, height: 420 })
        await expect(async () => {
          expect(await chance.evaluate(paintedUnderControls)).toBe('controls')
        }).toPass({ timeout: 15_000 })
      }
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.setViewportSize({ width: 390, height: 844 })
    })

    await test.step('a phone gives the tabs the row and sorts in More filters', async () => {
      // All four tabs fit, with nothing beside them.
      for (const name of ['Open', 'Closing soon', 'Following', 'Resolved'])
        await expect(page.getByRole('button', { name, exact: true })).toBeInViewport({ ratio: 1 })
      await expect(page.getByRole('combobox', { name: 'Sort by' })).toHaveCount(0)

      await page.getByRole('button', { name: 'More filters' }).click()
      const dialog = page.getByRole('dialog', { name: 'More filters' })
      const sort = dialog.getByRole('combobox', { name: 'Sort by' })
      await expect(sort).toHaveValue('newest')
      await sort.selectOption('most-popular')
      await dialog.getByRole('button', { name: 'Apply filters' }).click()
      await expect(page).toHaveURL((url) => url.searchParams.get('s') === 'most-popular')
      await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      // The sort the Member chose shows with the filters, and can go.
      const chosen = page.getByRole('button', { name: 'Remove sort Most traders' })
      await expect(chosen).toBeVisible()
      await chosen.click()
      await expect(page).toHaveURL((url) => (url.searchParams.get('s') ?? 'newest') === 'newest')
      await expect(chosen).toHaveCount(0)

      // Scrolled to the end, only the tabs stay in view. The new results
      // bring the list's start back into view when they land, so scroll
      // again until they have.
      await page.setViewportSize({ width: 390, height: 664 })
      await expect(async () => {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
        await expect(page.getByRole('searchbox', { name: 'Search markets' })).not.toBeInViewport({
          timeout: 1000,
        })
      }).toPass()
      await expect(page.getByRole('button', { name: 'Open', exact: true })).toBeInViewport()
      await page.evaluate(() => window.scrollTo(0, 0))

      // Wider screens keep the sort beside the tabs.
      await page.setViewportSize({ width: 1024, height: 844 })
      const inline = page.getByRole('combobox', { name: 'Sort by' })
      await expect(inline).toHaveValue('newest')
      await expect(inline.locator('option:checked')).toHaveText('Newest')
      // As wide as the name it shows, so the arrow sits beside it, though
      // other sorts have longer names.
      expect((await inline.boundingBox())!.width).toBeLessThan(110)
      // The tabs start where the cards do, underline and all.
      const left = async (locator: Locator) => (await locator.boundingBox())!.x
      expect(await left(page.getByRole('button', { name: 'Open', exact: true }))).toBeCloseTo(
        await left(rows.first()),
        0
      )
      // The controls wear the page's paper, not a card's colour.
      const [controls, paper] = await page.locator('[data-pinned]').evaluate((tabs) => {
        const background = (element: Element) => getComputedStyle(element).backgroundColor
        return [background(tabs.parentElement!), background(document.body)]
      })
      expect(controls).toBe(paper)
      await page.setViewportSize({ width: 390, height: 844 })
    })

    await test.step('resolved rows give the outcome, your result and the biggest winner', async () => {
      const resolved = page.getByRole('button', { name: 'Resolved', exact: true })
      await resolved.click()
      await expect(resolved).toHaveAttribute('aria-pressed', 'true')
      await expect(page).toHaveURL(
        (url) =>
          url.searchParams.get('f') === 'resolved' && url.searchParams.get('s') === 'resolve-date'
      )
      await expect(row(settled)).toContainText('YES')
      await expect(row(settled)).toContainText(/Your result \+Ṁ\d+/)
      await expect(row(settled)).toContainText(/Biggest winner.*\+Ṁ\d+/)
      await expect(row(settled).locator('[data-new-to-you]')).toHaveCount(0)
    })

    await test.step('phone filters keep Apply above the bottom navigation', async () => {
      await page.setViewportSize({ width: 390, height: 664 })
      await page.getByRole('button', { name: 'More filters' }).click()
      const dialog = page.getByRole('dialog', { name: 'More filters' })
      const apply = dialog.getByRole('button', { name: 'Apply filters' })
      await expect(apply).toBeInViewport({ ratio: 1 })
      const bar = page.getByRole('navigation', { name: 'Bottom navigation' })
      const applyBox = (await apply.boundingBox())!
      expect(applyBox.y + applyBox.height).toBeLessThanOrEqual((await bar.boundingBox())!.y)
      await expect(dialog.getByRole('combobox', { name: 'Sort by' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
    })

    await test.step('the greeting sends the creator of a closed market to resolve it', async () => {
      await creatorPage.setViewportSize({ width: 390, height: 664 })
      await creatorPage.goto('/')
      const resolve = creatorPage.getByRole('link', {
        name: `“${waiting.question}” is closed and 1 member is waiting on your call.`,
      })
      await expect(resolve).toHaveAttribute('href', waiting.path + '#resolve')
      await expect(resolve).toBeInViewport({ ratio: 1 })
      await resolve.click()
      await expect(creatorPage).toHaveURL(waiting.path + '#resolve')
      await expect(creatorPage.getByText('If you know the answer, resolve')).toBeVisible()
    })

    await test.step('opening a market clears its dot', async () => {
      // Back to the Open tab, where the unseen market is.
      await page.goto('/')
      await row(unseen).getByRole('link').click()
      await expect(page).toHaveURL(unseen.path)
      await expect(page.getByRole('heading', { level: 1, name: unseen.question })).toBeVisible()
      await expect
        .poll(async () => {
          await page.goto('/')
          return row(unseen).locator('[data-new-to-you]').count()
        })
        .toBe(0)
    })
  } finally {
    await creatorPage.close()
  }
})

test('on a phone, Home keeps what a Member chose, where they were, and their focus', async ({
  page,
  browser,
  baseURL,
}) => {
  const maker = await browser.newPage({ baseURL })
  try {
    await signIn(maker, 'home-keep-maker')
    await join(maker, 'home-keep-maker')
    await signIn(page, 'home-keep')
    await join(page, 'home-keep')
    const questions = [
      'Will the pier reopen by Friday?',
      'Will the market hall flood again?',
      'Will the swifts nest under the eaves?',
    ]
    for (const [i, question] of questions.entries()) {
      const market = await create(maker, question, i + 1)
      await post(page, '/api/v0/bet', { contractId: market.id, outcome: 'YES', amount: 10 })
    }
    for (const question of [
      'Will the allotments get a new shed?',
      'Will the bandstand be repainted?',
      'Will the night market return?',
      'Will the canal path be resurfaced?',
    ])
      await create(maker, question, 20)

    await page.setViewportSize({ width: 390, height: 664 })
    await page.goto('/')
    const rows = page.locator('li[data-market-id]')

    await test.step('Club initiation stays as left, to Topics and back', async () => {
      const toggle = page
        .getByRole('region', { name: 'Club initiation' })
        .getByRole('button', { name: /^Club initiation/ })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      // As “All matching topics” does: the same page, another view.
      await page.evaluate(() =>
        (
          window as unknown as { next: { router: { push: (url: string) => Promise<boolean> } } }
        ).next.router.push('/?t=Topics')
      )
      await expect(page.getByRole('heading', { name: 'Topics', level: 1 })).toBeVisible()
      await page.goBack()
      await expect(page.getByRole('heading', { name: 'Markets', level: 1 })).toBeVisible()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    })

    await test.step('a new market keeps the focused card focused and in place', async () => {
      // The fifth card, which a new market moves past Latest in the club.
      const fifth = rows.nth(4)
      const id = await fifth.getAttribute('data-market-id')
      const card = page.locator(`li[data-market-id="${id}"]`)
      const link = card.getByRole('link').first()
      // A phone has no pointer: one left over the card would lift it 2px.
      await page.mouse.move(0, 0)
      await link.scrollIntoViewIfNeeded()
      // At once: a wheel would land a frame later, after the reading below.
      await page.evaluate(() => window.scrollBy({ top: 120, behavior: 'instant' }))
      await link.focus()
      const before = (await link.boundingBox())!.y
      const fresh = await create(maker, 'Will the lido open before June?', 30)
      await expect(page.locator(`li[data-market-id="${fresh.id}"]`)).toBeAttached({
        timeout: 20_000,
      })
      await expect(link).toBeFocused()
      const after = (await link.boundingBox())!.y
      expect(Math.abs(after - before)).toBeLessThanOrEqual(2)
    })
  } finally {
    await maker.close()
  }
})

test('the ticker pauses until played again, and holds still with reduced motion', async ({
  page,
}) => {
  await signIn(page, 'ticker-member')
  await join(page, 'ticker-member')
  const market = await create(page, 'Will the sledging hill stay open all week?', 4)
  await post(page, '/api/v0/bet', { contractId: market.id, outcome: 'YES', amount: 10 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  const ticker = page.getByRole('region', { name: 'Live in the club' })
  const line = ticker.locator('.club-ticker')
  const track = ticker.locator('.club-ticker-track')
  const copies = ticker.locator('[data-copy]')
  const pause = ticker.getByRole('button', { name: 'Pause the ticker' })

  await test.step('Pause holds it still, each move once, scrolled by hand', async () => {
    await expect(track).toHaveCSS('animation-name', 'club-ticker')
    await pause.click()
    await expect(pause).toHaveAttribute('aria-pressed', 'true')
    await expect(track).toHaveCSS('animation-name', 'none')
    await expect(line).toHaveCSS('overflow-x', 'auto')
    await expect(copies.first()).toBeHidden()
  })

  await test.step('it stays paused until played again', async () => {
    await page.reload()
    await expect(pause).toHaveAttribute('aria-pressed', 'true')
    await expect(track).toHaveCSS('animation-name', 'none')
    await pause.click()
    await expect(pause).toHaveAttribute('aria-pressed', 'false')
    await expect(track).toHaveCSS('animation-name', 'club-ticker')
  })

  await test.step('with reduced motion it never moves, and scrolls by hand', async () => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(track).toHaveCSS('animation-name', 'none')
    await expect(line).toHaveCSS('overflow-x', 'auto')
    await expect(copies.first()).toBeHidden()
    await expect(pause).toBeHidden()
  })
})
