import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join as joinPath } from 'node:path'

import { expect, test, type Locator, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

const DAY = 86_400_000
// Long enough to wrap past two lines on a phone.
const rules =
  'Resolves YES if the community garden opens to the public before the deadline, as announced ' +
  'on its noticeboard or website. A soft opening for volunteers does not count. If the opening ' +
  'is postponed past the deadline, this resolves NO. Photos posted by members count as evidence ' +
  'when the official announcement is late.'

// Until a market has a bet, Comments is all there is below it: a heading,
// not a row of one tab.
const commentsHeading = (page: Page) => page.getByRole('heading', { name: /^Comments/ })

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
    description: rules,
  })
  return { id: id as string, path: new URL(url, 'http://localhost').pathname }
}

test('market links preview their banner and open through sign-in', async ({
  page,
  browser,
  baseURL,
}) => {
  const author = await browser.newPage({ baseURL })
  try {
    await signIn(author, 'market-banner')
    await join(author, 'market-banner')
    const question = 'Will the club spot an owl this month?'
    const market = await create(author, question)
    const bytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64'
    )
    const upload = await author.request.post('/api/upload', {
      multipart: { file: { name: 'owl.png', mimeType: 'image/png', buffer: bytes } },
    })
    expect(upload.ok(), await upload.text()).toBe(true)
    const { url: coverImageUrl } = await upload.json()
    await post(author, '/api/v0/market/' + market.id + '/update', { coverImageUrl })
    const filename = coverImageUrl.split('/').at(-1)
    const imageUrl = new URL('/media/market-banners/' + market.id + '/' + filename, baseURL).href

    const preview = await page.request.get(market.path, {
      headers: {
        'user-agent': 'ExamplePreviewFetcher/1.0',
        'sec-fetch-dest': 'document',
        'sec-fetch-mode': 'navigate',
      },
      maxRedirects: 0,
    })
    expect(preview.status()).toBe(200)
    expect(await preview.text()).toContain('property="og:image" content="' + imageUrl + '"')
    const image = await page.request.get(imageUrl)
    expect(image.status()).toBe(200)
    expect(await image.body()).toEqual(bytes)
    expect((await page.request.get(coverImageUrl)).status()).toBe(401)

    const destination = market.path + '?tab=bets'
    const browserPreview = await page.goto(destination)
    expect(browserPreview?.status()).toBe(200)
    await expect(page).toHaveURL(destination)
    await expect(page.getByRole('heading', { name: question })).toBeVisible()
    const banner = page.locator('main img')
    await expect(banner).toHaveAttribute('src', imageUrl)
    await expect(banner).toHaveJSProperty('naturalWidth', 1)
    await expect(page.getByText(rules)).toHaveCount(0)
    await page.getByRole('link', { name: 'Sign in to view this market' }).click()
    await expect(page).toHaveURL(
      (url) => url.pathname === '/sign-in' && url.searchParams.get('next') === destination
    )
    await author.goto(market.path)
    await expect(author.locator('meta[property="og:image"]')).toHaveAttribute('content', imageUrl)
  } finally {
    await author.close()
  }
})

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

    await test.step('the chance and Bet buttons come first on a phone, then the rules', async () => {
      // The creator's page too, with Manage in the header.
      await author.setViewportSize({ width: 390, height: 664 })
      await author.goto(market.path)
      const yes = author.getByRole('button', { name: 'Bet YES', exact: true })
      await expect(yes).toBeInViewport({ ratio: 1 })
      await expect(author.getByText('chance of Yes')).toBeInViewport()
      const rulesBox = await author
        .locator('section')
        .filter({ hasText: 'How this resolves' })
        .boundingBox()
      expect(rulesBox!.y).toBeGreaterThan((await yes.boundingBox())!.y)
    })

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

    await test.step('with no bets, Comments is a heading that prompts for the first', async () => {
      await expect(page.getByRole('heading', { name: 'Comments', exact: true })).toBeVisible()
      await expect(page.getByRole('tab')).toHaveCount(0)
      await expect(page.getByText('No comments yet')).toBeVisible()
      await page.getByRole('button', { name: 'Write the first comment' }).click()
      await expect(page.getByRole('combobox', { name: 'Comment', exact: true })).toBeFocused()
      await post(author, '/api/v0/comment', {
        contractId: market.id,
        content: 'The beds are planted already',
      })
      await page.reload()
      await expect(page.getByRole('heading', { name: 'Comments 1', exact: true })).toBeVisible()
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
      // The bet brought the tabs, Comments among them with its count.
      await expect(page.getByRole('tab', { name: 'Comments 1', exact: true })).toBeVisible()
      await page.getByRole('tab', { name: /^Bets/ }).click()
      await expect(page.getByRole('switch', { name: 'Hide API bets' })).toHaveCount(0)
    })
  } finally {
    await author.close()
  }
})

test('on a wide screen the market page keeps one left and one right edge, clear of the sidebar', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, 'market-edges')
  await join(page, 'market-edges')
  const market = await create(page, 'Will the footpath be resurfaced by autumn?')
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(market.path)

  const box = async (locator: Locator) => {
    await locator.scrollIntoViewIfNeeded()
    const { x, width } = (await locator.boundingBox())!
    return { left: Math.round(x), right: Math.round(x + width) }
  }
  const rulesBox = await box(page.locator('section').filter({ hasText: 'How this resolves' }))
  const blocks = [
    page.getByRole('region', { name: 'Chance over time' }),
    // The Comments heading's row, ruled off from the comments.
    commentsHeading(page).locator('xpath=..'),
    // The dashed box that asks for the first comment.
    page.getByText('No comments yet').locator('xpath=..'),
  ]
  for (const block of blocks) expect(await box(block)).toEqual(rulesBox)

  // The toolbar's ends sit on the same edges: the back arrow, and Manage.
  const arrow = await box(page.getByRole('link', { name: 'Back to Markets' }).locator('svg'))
  expect(Math.abs(arrow.left - rulesBox.left)).toBeLessThanOrEqual(1)
  const manage = await box(page.getByRole('button', { name: 'Manage' }))
  expect(Math.abs(manage.right - rulesBox.right)).toBeLessThanOrEqual(1)

  const sidebar = await box(page.getByRole('navigation', { name: 'Sidebar' }))
  expect(rulesBox.left - sidebar.right).toBeGreaterThanOrEqual(16)

  // For another Member the toolbar ends in a menu of dots. The dots end on the
  // edge, their button reaches past it, and the page still doesn't scroll sideways.
  await post(page, '/api/admin-create-invitation', {
    email: 'ui-market-edges-member@e2e.test',
    send: false,
  })
  const member = await browser.newPage({ baseURL })
  try {
    await signIn(member, 'market-edges-member')
    await join(member, 'market-edges-member')
    for (const width of [1280, 390]) {
      await member.setViewportSize({ width, height: 900 })
      await member.goto(market.path)
      const rules = await box(member.locator('section').filter({ hasText: 'How this resolves' }))
      const dots = await box(
        member.getByRole('button', { name: 'Open options', exact: true }).first().locator('svg')
      )
      expect(Math.abs(dots.right - rules.right), `dots at ${width}px`).toBeLessThanOrEqual(1)
      expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  } finally {
    await member.close()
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
    // The caller's first visit reveals the result in a modal dialog, which
    // hides the page until it's closed.
    const reveal = page.getByRole('dialog', { name: /^Result: / })
    await expect(reveal.getByRole('button')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(reveal).toHaveCount(0)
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

test('on a phone, a bar keeps the bet in reach, and two answers are rows', async ({
  page,
  browser,
  baseURL,
}) => {
  const author = await browser.newPage({ baseURL })
  try {
    await signIn(author, 'bar-author')
    await join(author, 'bar-author')
    await signIn(page, 'bar-bettor')
    await join(page, 'bar-bettor')
    await page.setViewportSize({ width: 390, height: 664 })
    const bar = page.getByRole('region', { name: 'Bet on this market' })
    // The dialog's submit names the side it opened on.
    const opensOn = async (side: RegExp) => {
      const dialog = page.getByRole('dialog', { name: /^Bet on / })
      await dialog.getByRole('textbox', { name: 'Bet amount' }).fill('10')
      await expect(dialog.getByRole('button', { name: side })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    }

    await test.step('a yes/no market: the bar shows once Bet scrolls away', async () => {
      const market = await create(author, 'Will the bakery open a second shop this year?')
      await page.goto(market.path)
      await expect(page.getByRole('button', { name: 'Bet YES', exact: true })).toBeInViewport()
      await expect(bar).toHaveCount(0)
      await commentsHeading(page).scrollIntoViewIfNeeded()
      await page.mouse.wheel(0, 600)
      await expect(bar).toBeInViewport()
      await expect(bar).toContainText('50% chance')
      await bar.getByRole('button', { name: 'Bet NO', exact: true }).click()
      await opensOn(/^Bet .*10 on NO$/)
      // Typing a comment, it gives way.
      await page.getByRole('button', { name: 'Write the first comment' }).click()
      const comment = page.getByRole('combobox', { name: 'Comment', exact: true })
      await expect(comment).toBeFocused()
      await expect(bar).toHaveCount(0)
      await comment.blur()
      await expect(bar).toBeInViewport()
    })

    await test.step('a two-answer market: rows, and the bar, open the side tapped', async () => {
      const { url } = await post(author, '/api/v0/market', {
        question: 'Which loaf wins the village bake-off?',
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Lemon tart', 'Rye loaf'],
        addAnswersMode: 'DISABLED',
        shouldAnswersSumToOne: true,
        closeTime: Date.now() + 7 * DAY,
        liquidityTier: 100,
        description: rules,
      })
      await page.goto(new URL(url, 'http://localhost').pathname)
      const rye = page.getByRole('button', { name: /^Bet on Rye loaf, \d+%$/ })
      await expect(rye.first()).toBeInViewport()
      await rye.first().click()
      await opensOn(/^Bet .*10 on Rye loaf$/)
      await commentsHeading(page).scrollIntoViewIfNeeded()
      await page.mouse.wheel(0, 600)
      await expect(bar).toBeInViewport()
      await bar.getByRole('button', { name: /^Bet on Lemon tart, \d+%$/ }).click()
      await opensOn(/^Bet .*10 on Lemon tart$/)
    })

    await test.step('wider than a tablet, no bar', async () => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await expect(bar).toHaveCount(0)
    })
  } finally {
    await author.close()
  }
})

// Each market type puts its resolve panel somewhere else: below the chart, in
// place of the answers, or after a numeric or date chart. Opening it brings
// it into view on a phone, wherever it is.
test('Resolve early brings the resolve panel into view on every kind of market', async ({
  page,
}) => {
  await signIn(page, 'resolve-scroll')
  const { username } = await join(page, 'resolve-scroll')
  await page.setViewportSize({ width: 390, height: 844 })
  const closeTime = Date.now() + 7 * DAY
  const year = (y: number) => Date.UTC(y, 6, 1)
  const kinds = {
    BINARY: { outcomeType: 'BINARY', initialProb: 50 },
    PSEUDO_NUMERIC: { outcomeType: 'PSEUDO_NUMERIC', min: 0, max: 100, initialValue: 50 },
    // Answers that resolve one by one, each with its own picker.
    INDEPENDENT: {
      outcomeType: 'MULTIPLE_CHOICE',
      answers: ['The baker', 'The butcher', 'The florist'],
      shouldAnswersSumToOne: false,
      addAnswersMode: 'DISABLED',
    },
    MULTI_NUMERIC: {
      outcomeType: 'MULTI_NUMERIC',
      answers: ['0-10', '10-20', '20-30'],
      midpoints: [5, 15, 25],
      shouldAnswersSumToOne: true,
      unit: 'kg',
    },
    DATE: {
      outcomeType: 'DATE',
      answers: ['2027', '2028', '2029'],
      midpoints: [year(2027), year(2028), year(2029)],
      shouldAnswersSumToOne: true,
      timezone: 'UTC',
    },
    // Creating one is turned off: it starts as buckets and becomes a number.
    NUMBER: {
      outcomeType: 'MULTI_NUMERIC',
      answers: ['0-10', '10-20', '20-30'],
      midpoints: [5, 15, 25],
      shouldAnswersSumToOne: true,
      unit: '',
    },
  }
  for (const [kind, data] of Object.entries(kinds)) {
    await test.step(kind, async () => {
      const { id, slug } = await post(page, '/api/v0/market', {
        question: `Where will the ${kind.toLowerCase()} market's resolver open?`,
        closeTime,
        liquidityTier: 100,
        ...data,
      })
      if (kind === 'NUMBER') becomeNumber(id)
      await page.goto(`/${username}/${slug}`)
      const panel = page.locator('[data-resolve-panel]')
      await expect(panel).toHaveCount(0)
      const openResolver = async () => {
        await page.getByRole('button', { name: 'Manage', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Resolve early' }).click()
      }
      if (kind === 'INDEPENDENT') {
        const chunk = independentResolverChunk()
        let release!: () => void
        const blocked = new Promise<void>((resolve) => (release = resolve))
        const pattern = `**/_next/${chunk}`
        await page.route(pattern, async (route) => {
          await blocked
          await route.continue()
        })
        try {
          const requested = page.waitForRequest((request) =>
            new URL(request.url()).pathname.endsWith(`/${chunk}`)
          )
          await openResolver()
          await requested
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
              )
          )
          await expect(panel).toHaveCount(0)
          release()
          await expect(panel).toBeInViewport()
        } finally {
          release()
          await page.unroute(pattern)
        }
      } else {
        await openResolver()
        await expect(panel).toBeInViewport()
      }
    })
  }
})

function independentResolverChunk() {
  const build = joinPath(__dirname, '../web/.next')
  const manifest = JSON.parse(readFileSync(joinPath(build, 'react-loadable-manifest.json'), 'utf8'))
  const entry =
    manifest['components/contract/contract-overview.tsx -> ../answers/answer-resolve-panel']
  const chunk = (entry.files as string[]).find((path) =>
    readFileSync(joinPath(build, path), 'utf8').includes('Submit all resolutions')
  )
  if (!chunk) throw new Error('Independent resolver chunk is missing from the build')
  return chunk
}

// Turns a bucketed market into a NUMBER market, as one made before creating
// them was turned off.
function becomeNumber(id: string) {
  const sql = `UPDATE contracts SET data = json_set(data, '$.outcomeType', 'NUMBER', '$.min', 0,
    '$.max', 30) WHERE id = '${id.replaceAll("'", "''")}'`
  execFileSync(
    'node_modules/.bin/wrangler',
    ['d1', 'execute', 'DB', '--local', '--persist-to', '.wrangler/e2e', '--command', sql],
    { env: { ...process.env, CI: '1' } }
  )
}

test('a link alone on its line in a comment shows what it points at', async ({ page, baseURL }) => {
  await signIn(page, 'market-embeds')
  await join(page, 'market-embeds')
  const other = await create(page, 'Will the ferry run on Sundays?')
  const market = await create(page, 'Will the bridge reopen by June?')
  const origin = new URL(baseURL!).origin
  // Nothing goes out to the open web, the YouTube thumbnail included, and a
  // stand-in answers for the page a link previews.
  await page.route(
    (url) => url.hostname !== new URL(origin).hostname,
    (route) => route.abort()
  )
  await page.route('**/api/fetch-link-preview?*', (route) =>
    route.fulfill({
      json: {
        url: 'https://example.com/notice',
        title: 'Bridge works notice',
        description: 'The works finish in May.',
        image: '',
      },
    })
  )
  const youtube = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  const marketLink = origin + other.path
  const previewed = 'https://example.com/notice'
  await post(page, '/api/v0/comment', {
    contractId: market.id,
    content: [
      'Everything I found about the bridge:',
      `${origin}/logo.png`,
      `${origin}/media/bridge-walk.mp4`,
      youtube,
      marketLink,
      previewed,
      'More at https://example.com/inline in the middle of a line.',
    ].join('\n'),
  })
  await page.goto(market.path)
  const comments = page.getByRole('region', { name: /^Comments/ })
  await comments.getByText('Everything I found about the bridge:').scrollIntoViewIfNeeded()

  await test.step('an image and a video load natively, the video only once played', async () => {
    const image = comments.locator(`img[src="${origin}/logo.png"]`)
    await image.scrollIntoViewIfNeeded()
    await expect(image).toBeVisible()
    const video = comments.locator('video')
    await expect(video).toHaveAttribute('src', `${origin}/media/bridge-walk.mp4`)
    await expect(video).toHaveAttribute('preload', 'none')
  })

  // Each of the others is its link until it scrolls into view, then what
  // the link points at; scrolling past an earlier one may already show it,
  // or swap it in while this scrolls, so this tries again.
  const reveal = (url: string, shown: Locator) =>
    expect(() =>
      comments
        .getByRole('link', { name: url, exact: true })
        .or(shown)
        .first()
        .scrollIntoViewIfNeeded({ timeout: 5000 })
    ).toPass()

  await test.step('a YouTube link shows a player that loads on click', async () => {
    const play = comments.getByRole('button', { name: 'Watch YouTube video' })
    await reveal(youtube, play)
    await expect(play).toBeVisible()
    await expect(comments.locator('iframe')).toHaveCount(0)
  })

  await test.step('a link to a market in the Club shows its card', async () => {
    const card = comments.getByRole('link', { name: 'Will the ferry run on Sundays?' })
    await reveal(marketLink, card)
    await expect(card).toHaveAttribute('href', other.path)
  })

  await test.step('any other link shows a preview card', async () => {
    const card = comments.getByRole('link', { name: /Bridge works notice/ })
    await reveal(previewed, card)
    await expect(card).toHaveAttribute('href', previewed)
    await expect(card).toContainText('The works finish in May.')
  })

  await test.step('a link within a line stays a link', async () => {
    await expect(comments.getByText(/^More at .* in the middle of a line\.$/)).toBeVisible()
    await expect(
      comments.getByRole('link', { name: 'https://example.com/inline', exact: true })
    ).toHaveAttribute('target', '_blank')
  })
})

test('the server renders Your position, so it shows before any script runs', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, 'market-no-script')
  await join(page, 'market-no-script')
  const market = await create(page, 'Will the night bus return?')
  await post(page, '/api/v0/bet', { contractId: market.id, outcome: 'YES', amount: 20 })
  const noScript = await browser.newContext({
    baseURL,
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  })
  try {
    const visitor = await noScript.newPage()
    await visitor.goto(market.path)
    const card = visitor.getByRole('region', { name: 'Your position' })
    await expect(card).toBeVisible()
    await expect(card.getByText(/^You hold [\d.]+ YES shares\./)).toBeVisible()
    await expect(card).toContainText('Ṁ20')
  } finally {
    await noScript.close()
  }
})

test('a Rules draft survives the market closing while it is open', async ({ page }) => {
  await signIn(page, 'rules-draft')
  await join(page, 'rules-draft')
  const { url } = await post(page, '/api/v0/market', {
    question: 'Will the lighthouse keeper retire this winter?',
    outcomeType: 'BINARY',
    initialProb: 50,
    closeTime: Date.now() + 20_000,
    liquidityTier: 100,
    description: rules,
  })
  await page.goto(new URL(url, 'http://localhost').pathname)
  await page.getByRole('button', { name: 'Manage', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Rules', exact: true }).click()
  const editor = page.getByRole('combobox', { name: 'Rules' })
  await editor.fill('Resolves YES if the keeper hands over the lamp before the first snow.')
  // The market closes while the Rules are open.
  await expect(page.getByRole('button', { name: 'Bet YES', exact: true })).toHaveCount(0, {
    timeout: 30_000,
  })
  await expect(page.getByRole('combobox', { name: 'Rules' })).toHaveValue(
    'Resolves YES if the keeper hands over the lamp before the first snow.'
  )
})

// The overview remounts when the market closes, but not while a resolver in
// it is open: the picks would go with it (the review of #188).
test('a resolver open as the market closes keeps its picks', async ({ page }) => {
  await signIn(page, 'resolve-deadline')
  const { username } = await join(page, 'resolve-deadline')
  const { slug } = await post(page, '/api/v0/market', {
    question: 'Which stall will open first at the harbour market?',
    outcomeType: 'MULTIPLE_CHOICE',
    answers: ['The oyster bar', 'The smokehouse'],
    shouldAnswersSumToOne: false,
    addAnswersMode: 'DISABLED',
    closeTime: Date.now() + 20_000,
    liquidityTier: 100,
  })
  await page.goto(`/${username}/${slug}`)
  await page.getByRole('button', { name: 'Manage', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Resolve early' }).click()
  const panel = page.locator('[data-resolve-panel]')
  await panel.getByRole('button', { name: 'YES', exact: true }).first().click()
  await expect(panel).toContainText('1 answer selected for resolution')

  // The market closes while the resolver is open.
  await expect(page.getByText('Resolve it to pay out')).toBeVisible({ timeout: 30_000 })
  await expect(panel).toContainText('1 answer selected for resolution')
})

test('those who run a market reach its Liquidity once it has closed', async ({ page }) => {
  await signIn(page, 'liquidity-closed')
  await join(page, 'liquidity-closed')
  const market = await create(page, 'Will the orchard fill twenty crates?')
  await post(page, `/api/v0/market/${market.id}/close`, {})
  await page.goto(market.path)
  await page.getByRole('button', { name: 'Manage', exact: true }).click()
  const menu = page.getByRole('menu')
  // Nothing can be added to a closed market, but its Liquidity can be read.
  await expect(menu.getByRole('menuitem', { name: 'Add liquidity' })).toHaveCount(0)
  await menu.getByRole('menuitem', { name: 'Liquidity', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Liquidity' })).toBeVisible()
})

test('a creator changes the cover from Manage, and can leave it to the title again', async ({
  page,
}) => {
  await signIn(page, 'cover-manage')
  await join(page, 'cover-manage')
  const market = await create(page, 'Will the orchard fill twenty crates by Christmas?')
  await page.goto(market.path)
  const cover = page.locator('[data-market-cover]')
  await expect(cover).toHaveText('🎄')
  const pick = async (choice: string) => {
    await page.getByRole('button', { name: 'Manage', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Cover emoji' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('radio', { name: choice }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
  }
  const retitle = (question: string) =>
    post(page, '/api/v0/market/' + market.id + '/update', { question })
  // The page follows the edit as it happens.
  await pick('🏆')
  await expect(cover).toHaveText('🏆')
  // The title's own emoji, picked, is a pick: a new title leaves it.
  await pick('🎄')
  await expect(cover).toHaveText('🎄')
  await retitle('Will the Chargers win on Sunday?')
  await page.reload()
  await expect(cover).toHaveText('🎄')
  // Left to the title, the cover follows it.
  await pick('From the title')
  await expect(cover).toHaveText('🏈')
  await retitle('Will the Lakers win on Sunday?')
  await page.reload()
  await expect(cover).toHaveText('🏀')
})

test('on a phone, Cover emoji that couldn’t load offers to try again, clear of the header', async ({
  page,
}) => {
  await signIn(page, 'cover-retry')
  await join(page, 'cover-retry')
  const market = await create(page, 'Will the orchard fill twenty crates by Christmas?')
  await page.setViewportSize({ width: 390, height: 664 })
  await page.goto(market.path)
  await page.getByRole('button', { name: 'Manage', exact: true }).click()
  const item = page.getByRole('menuitem', { name: 'Cover emoji' })
  await expect(item).toBeVisible()
  // The dialog's code doesn't arrive.
  const chunks = '**/_next/static/chunks/**'
  await page.route(chunks, (route) => route.abort())
  await item.click()
  const retry = page.getByRole('button', { name: 'Couldn’t load. Try again' })
  await expect(retry).toBeVisible()
  // Nothing takes the tap from it: the phone's header is under it.
  await retry.click({ trial: true, timeout: 5000 })
  await page.unroute(chunks)
  await retry.click()
  await expect(
    page.getByRole('dialog').getByRole('radio', { name: 'From the title' })
  ).toBeVisible()
})

test('in a bet ticket, Share that couldn’t load offers to try again, in reach of the keyboard', async ({
  page,
}) => {
  await signIn(page, 'share-retry')
  await join(page, 'share-retry')
  const market = await create(page, 'Will the orchard sell out of cider by New Year?')
  await page.setViewportSize({ width: 390, height: 664 })
  await page.goto(market.path)
  await commentsHeading(page).scrollIntoViewIfNeeded()
  await page.mouse.wheel(0, 600)
  const bar = page.getByRole('region', { name: 'Bet on this market' })
  await bar.getByRole('button', { name: 'Bet YES', exact: true }).click()
  const ticket = page.getByRole('dialog', { name: /^Bet on / })
  await ticket.getByRole('textbox', { name: 'Bet amount' }).fill('10')
  await ticket.getByRole('button', { name: /^Bet .*10 on YES$/ }).click()
  await expect(ticket.getByText('Bet placed')).toBeVisible()
  // Share's code doesn't arrive.
  const chunks = '**/_next/static/chunks/**'
  await page.route(chunks, (route) => route.abort())
  await ticket.getByRole('button', { name: 'Share', exact: true }).click()
  const retry = page.getByRole('button', { name: 'Couldn’t load. Try again' })
  await expect(retry).toBeVisible()
  // The ticket keeps the keyboard inside it: Try again is in there too.
  await expect(ticket.getByRole('button', { name: 'Couldn’t load. Try again' })).toBeVisible()
  let reached = false
  for (let i = 0; i < 12 && !reached; i++) {
    await page.keyboard.press('Tab')
    reached = await retry.evaluate((button) => button === document.activeElement)
  }
  expect(reached).toBe(true)
  await page.unroute(chunks)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Copy image' })).toBeVisible()
})

test('on a phone, the pinned toolbar leaves the question room, and the bar its focus', async ({
  page,
  browser,
  baseURL,
}) => {
  const author = await browser.newPage({ baseURL })
  try {
    await signIn(author, 'pinned-author')
    await join(author, 'pinned-author')
    // An Admin, who has Manage on every market: the fullest toolbar.
    await signIn(page, 'pinned-admin')
    await join(page, 'pinned-admin')
    const market = await create(author, 'Will the harbour wall be finished by the spring tides?')
    await page.setViewportSize({ width: 390, height: 664 })
    await page.goto(market.path)
    const toolbar = page.locator('[data-market-toolbar]')
    const yes = page.getByRole('button', { name: 'Bet YES', exact: true })
    const bar = page.getByRole('region', { name: 'Bet on this market' })

    await test.step('pinned, the question keeps at least 150px', async () => {
      await page.mouse.wheel(0, 900)
      await expect(toolbar.getByRole('button', { name: 'Manage', exact: true })).toBeVisible()
      await expect(
        toolbar.getByRole('button', { name: /^(Follow|Unfollow) market$/ })
      ).toBeVisible()
      const question = toolbar.getByText('Will the harbour wall be finished by the spring tides?')
      const box = await question.boundingBox()
      expect(box!.width).toBeGreaterThanOrEqual(150)
    })

    await test.step('Enter opens the bet from the bar; Escape gives the bar its focus back', async () => {
      await expect(bar).toBeInViewport()
      const no = bar.getByRole('button', { name: 'Bet NO', exact: true })
      await no.focus()
      await page.keyboard.press('Enter')
      const dialog = page.getByRole('dialog', { name: /^Bet on / })
      await expect(dialog.getByRole('textbox', { name: 'Bet amount' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog', { name: /^Bet on / })).toHaveCount(0)
      await expect(no).toBeFocused()
    })

    await test.step('the bar comes in at the toolbar’s edge, safe area included', async () => {
      // A home-screen web app on a notched phone: the header grows by 47px.
      await page.addStyleTag({
        content: '[data-phone-header] { --sticky-top: calc(3.5rem + 47px) !important; }',
      })
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.evaluate(() => window.dispatchEvent(new Event('resize')))
      const edge = await toolbar.evaluate(
        (element: HTMLElement) => parseFloat(getComputedStyle(element).top) + element.offsetHeight
      )
      expect(edge).toBe(56 + 47 + 56)
      // The buttons end under the taller headers, though below where the
      // headers would end without the inset.
      const bottom = await yes.evaluate((element) => element.getBoundingClientRect().bottom)
      await page.evaluate((by) => window.scrollBy(0, by), bottom - (edge - 20))
      await expect(bar).toBeInViewport()
    })
  } finally {
    await author.close()
  }
})

test('a market’s tabs load as the reader nears them, or at once for a link into them', async ({
  page,
}) => {
  await signIn(page, 'tabs-deferred')
  await join(page, 'tabs-deferred')
  const market = await create(page, 'Will the village fete raise a record sum?')
  await post(page, '/api/v0/comment', {
    contractId: market.id,
    content: 'The cake stall alone should do it.',
  })
  await page.setViewportSize({ width: 390, height: 664 })
  const comments = commentsHeading(page)

  await page.goto(market.path)
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(comments).toBeVisible()
  await expect(page.getByText('The cake stall alone should do it.')).toBeVisible()

  await page.goto(`${market.path}#discussion`)
  await expect(comments).toBeInViewport()
  await expect(page.getByText('The cake stall alone should do it.')).toBeVisible()
})

test('a sticky-bar recommendation records an impression only after it scrolls into view', async ({
  page,
  browser,
  baseURL,
}) => {
  const author = await browser.newPage({ baseURL })
  try {
    await signIn(author, 'prompt-author')
    await join(author, 'prompt-author')
    await post(author, '/api/admin-create-invitation', {
      email: 'ui-prompt-member@e2e.test',
      send: false,
    })
    await signIn(page, 'prompt-member')
    await join(page, 'prompt-member')
    const source = await create(author, 'Will the footbridge open by spring?')
    const recommendation = await create(author, 'Will the railway museum open by spring?')
    const response = await author.request.get(`/api/v0/market/${recommendation.id}`)
    expect(response.ok()).toBe(true)
    const candidate = await response.json()
    await page.route('**/api/get-related-markets-by-group?*', (route) =>
      route.fulfill({ json: { groupContracts: [candidate], hasMore: false } })
    )
    for (let i = 0; i < 12; i++) {
      await post(author, '/api/v0/comment', {
        contractId: source.id,
        content: `Bridge construction update number ${i + 1}.`,
      })
    }

    const events: { name: string; properties?: { candidateIds?: string[] } }[] = []
    await page.route('**/api/track-events', (route) => {
      events.push(...(route.request().postDataJSON()?.events ?? []))
      return route.fulfill({ status: 204 })
    })
    const impressions = () => events.filter((event) => event.name === 'next market prompt shown')
    const flushAnalytics = () => page.evaluate(() => window.dispatchEvent(new Event('pagehide')))

    await page.setViewportSize({ width: 390, height: 664 })
    await page.goto(`${source.path}?nextMarketPrompt=treatment`)
    await page.locator('#discussion').scrollIntoViewIfNeeded()
    await page
      .getByText('Bridge construction update number 8.', { exact: true })
      .scrollIntoViewIfNeeded()
    const bet = page
      .getByRole('region', { name: 'Bet on this market' })
      .getByRole('button', { name: 'Bet NO', exact: true })
    await expect(bet).toBeInViewport()
    await bet.click()
    const dialog = page.getByRole('dialog', { name: /^Bet on / })
    await dialog.getByRole('textbox', { name: 'Bet amount' }).fill('10')
    await dialog.getByRole('button', { name: /^Bet .*10 on NO$/ }).click()
    await expect(dialog).toHaveCount(0)
    await expect(bet).toBeFocused()
    const pick = page.getByRole('link', { name: candidate.question, exact: true }).first()
    await expect(pick).toBeVisible()
    await expect(pick).not.toBeInViewport()
    await flushAnalytics()
    await expect
      .poll(() => events.some((event) => event.name === 'next market prompt trigger'))
      .toBe(true)
    expect(impressions()).toHaveLength(0)

    await pick.scrollIntoViewIfNeeded()
    await expect(pick).toBeInViewport()
    await expect
      .poll(async () => {
        await flushAnalytics()
        return impressions().flatMap((event) => event.properties?.candidateIds ?? [])
      })
      .toEqual([recommendation.id])
    await page
      .getByText('Bridge construction update number 8.', { exact: true })
      .scrollIntoViewIfNeeded()
    await pick.scrollIntoViewIfNeeded()
    await flushAnalytics()
    expect(impressions()).toHaveLength(1)
  } finally {
    await author.close()
  }
})

test('a cancelled answer names the answer and returns the stake in the Inbox', async ({
  page,
  browser,
  baseURL,
}) => {
  const author = await browser.newPage({ baseURL })
  try {
    await signIn(author, 'cancel-author')
    await join(author, 'cancel-author')
    await signIn(page, 'cancel-holder')
    await join(page, 'cancel-holder')
    const market = await post(author, '/api/v0/market', {
      question: 'Which routes will the new bus service cover?',
      outcomeType: 'MULTIPLE_CHOICE',
      answers: ['Lane A', 'Lane B', 'Lane C'],
      shouldAnswersSumToOne: false,
      addAnswersMode: 'DISABLED',
      closeTime: Date.now() + 7 * DAY,
      liquidityTier: 100,
    })
    const readMarket = async () => {
      const response = await author.request.get(`/api/v0/market/${market.id}`)
      expect(response.ok()).toBe(true)
      return response.json()
    }
    const answerId = (await readMarket()).answers[0].id
    await post(page, '/api/v0/bet', { contractId: market.id, answerId, outcome: 'YES', amount: 10 })
    await post(author, `/api/v0/market/${market.id}/resolve`, { outcome: 'CANCEL', answerId })

    expect((await readMarket()).isResolved).toBe(false)
    await page.goto('/inbox')
    await expect(page.getByText(/cancelled “Lane A”/).first()).toBeVisible()
    await expect(page.getByText('You got Ṁ10 back.', { exact: true })).toBeVisible()
  } finally {
    await author.close()
  }
})
