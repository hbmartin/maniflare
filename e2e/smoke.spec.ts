import { expect, test, type Page } from '@playwright/test'

import { codesSentTo, nextCode, nextLink } from './codes'

// The instance end to end: the Operator signs in with a logged code and
// onboards, invites a member, and creates a market; the member opens the
// market, signs in with the email's link, onboards and bets; the Operator's
// open page shows the bet live.

const OPERATOR = 'operator@e2e.test'
const MEMBER = 'member@e2e.test'
const BRANDING_LOGO = 'img[src$="/media/branding/logo"]'
const DESCRIPTION_EDITOR = '.ProseMirror[contenteditable="true"]'

test('renders instance branding before hydration', async ({
  browser,
  baseURL,
  page,
}) => {
  const branding = process.env.E2E_BRANDING ?? 'full'
  const full = branding === 'full'
  const name = full ? 'E2E Markets' : 'Maniflare'
  const description =
    branding === 'default'
      ? 'Maniflare, a prediction market for its members.'
      : 'Forecasts for our test community.'
  const noJs = await browser.newContext({ baseURL, javaScriptEnabled: false })
  try {
    const signInPage = await noJs.newPage()
    await signInPage.goto('/sign-in')
    await expect(signInPage).toHaveTitle(`Sign in · ${name}`)
    await expect(signInPage.getByText(name, { exact: true })).toBeVisible()
    for (const meta of [
      'meta[name="description"]',
      'meta[property="og:description"]',
    ])
      await expect(signInPage.locator(meta)).toHaveAttribute(
        'content',
        description
      )
    const icon = signInPage.locator('link[rel="icon"]')
    const iconPath =
      branding === 'default' ? '/favicon.ico' : '/media/branding/favicon'
    await expect(icon).toHaveAttribute('href', iconPath)
    const iconResponse = await signInPage.request.get(iconPath)
    expect(iconResponse.ok()).toBe(true)
    if (!full) expect(iconResponse.url()).toMatch(/\/favicon\.ico$/)
    const shade = await signInPage
      .locator('html')
      .evaluate((html) =>
        getComputedStyle(html).getPropertyValue('--color-primary-500').trim()
      )
    if (full) {
      expect(shade).not.toBe('99 102 241')
      await expect(signInPage.locator(BRANDING_LOGO)).toHaveJSProperty(
        'complete',
        true
      )
      expect(
        await signInPage
          .locator(BRANDING_LOGO)
          .evaluate((img: HTMLImageElement) => img.naturalWidth)
      ).toBeGreaterThan(0)
    } else {
      expect(shade).toBe('99 102 241')
    }
  } finally {
    await noJs.close()
  }

  await page.goto('/sign-in')
  if (branding === 'partial') {
    await expect(page.locator(BRANDING_LOGO)).toHaveCount(0)
  }
  if (full) {
    const button = page.getByRole('button', { name: 'Email me a code' })
    const email = page.getByLabel('Email')
    await fillUntilEnabled(page, 'Email', 'visitor@e2e.test', 'Email me a code')
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expect
        .poll(() =>
          page
            .locator('html')
            .evaluate((html) => html.classList.contains('dark'))
        )
        .toBe(colorScheme === 'dark')
      await email.focus()
      await page.keyboard.press('Tab')
      await expect(button).toBeFocused()
      await expect(button).toHaveCSS('outline-style', 'solid')
      const [outline, canvas] = await button.evaluate((el) => {
        const style = getComputedStyle(el)
        return [style.outlineColor, style.getPropertyValue('--color-canvas-50')]
      })
      expect(contrastRatio(outline, canvas)).toBeGreaterThanOrEqual(3)

      const hoverColor = await page.evaluate(() => {
        const probe = document.createElement('div')
        probe.style.backgroundColor = 'rgb(var(--color-primary-solid-hover))'
        document.body.append(probe)
        const color = getComputedStyle(probe).backgroundColor
        probe.remove()
        return color
      })
      await button.hover()
      await expect(button).toHaveCSS('background-color', hoverColor)
      const text = await button.evaluate((el) => getComputedStyle(el).color)
      expect(contrastRatio(text, hoverColor)).toBeGreaterThanOrEqual(4.5)
    }
  }
})

function contrastRatio(first: string, second: string) {
  const luminance = (color: string) => {
    const channels = color.match(/\d+(?:\.\d+)?/g)!.map(Number)
    return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
      const srgb = channels[index] / 255
      const linear =
        srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
      return sum + weight * linear
    }, 0)
  }
  const a = luminance(first)
  const b = luminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

// Typing before React hydrates the page is lost when it does, so a field is
// filled until the form's button takes it.
async function fillUntilEnabled(
  page: Page,
  label: string,
  value: string,
  button: string
) {
  await expect(async () => {
    await page.getByLabel(label).fill(value)
    await expect(page.getByRole('button', { name: button })).toBeEnabled({
      timeout: 1000,
    })
  }).toPass({ timeout: 15_000 })
}

async function signIn(page: Page, email: string, from = '/') {
  await page.goto(from)
  await expect(page).toHaveURL(/\/sign-in/)
  const seen = codesSentTo(email)
  await fillUntilEnabled(page, 'Email', email, 'Email me a code')
  await page.getByRole('button', { name: 'Email me a code' }).click()
  await fillUntilEnabled(page, 'Code', await nextCode(email, seen), 'Sign in')
  await page.getByRole('button', { name: 'Sign in' }).click()
}

/**
 * Each sign-in step replaced its own history entry, so the page signed in
 * to is the tab's first page of ours, with no sign-in form to go back to.
 */
async function expectFirstPageOfTab(page: Page) {
  const index = await page.evaluate(
    () =>
      (
        window as unknown as {
          navigation: { currentEntry: { index: number } }
        }
      ).navigation.currentEntry.index
  )
  expect(index).toBe(0)
}

async function setPendingDescription(page: Page, html: string) {
  // Keep the autosave pending even if navigation or submission is slow.
  await page.locator(DESCRIPTION_EDITOR).evaluate((element, content) => {
    const { editor } = element as unknown as {
      editor: { commands: { setContent: (html: string) => void } }
    }
    const timers: Pick<Window, 'setTimeout'> = window
    const schedule = timers.setTimeout
    timers.setTimeout = (handler, delay, ...args) =>
      schedule.call(window, handler, delay === 500 ? 60_000 : delay, ...args)
    try {
      editor.commands.setContent(content)
    } finally {
      timers.setTimeout = schedule
    }
  }, html)
}

async function onboard(
  page: Page,
  username: string,
  landsOn: RegExp = /\/home/
) {
  await expect(page).toHaveURL(/\/onboarding/)
  await fillUntilEnabled(page, 'Username', username, 'Join')
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page).toHaveURL(landsOn)
}

test('sign in, invite, create a market, bet, and see it live', async ({
  browser,
  request,
}) => {
  // Any uncaught error in either page fails the test.
  const pageErrors: string[] = []
  let browserCount = 0
  const open = async () => {
    // Simulate separate visitors instead of sharing one sign-in rate limit.
    const context = await browser.newContext({
      extraHTTPHeaders: { 'cf-connecting-ip': `10.0.0.${++browserCount}` },
    })
    const page = await context.newPage()
    page.on('pageerror', (error) => pageErrors.push(error.message))
    return page
  }

  const operator = await open()
  const sockets: string[] = []
  operator.on('websocket', (socket) => sockets.push(socket.url()))
  await signIn(operator, OPERATOR)
  await expect(operator).toHaveURL(/\/onboarding/)
  await expect(operator.getByLabel('Username')).toBeVisible()
  expect(sockets).toEqual([])
  const fullBranding = (process.env.E2E_BRANDING ?? 'full') === 'full'
  if (fullBranding) {
    await expect(
      operator.getByText('E2E Markets', { exact: true })
    ).toBeVisible()
    await expect(operator.locator(BRANDING_LOGO)).toBeVisible()
  }
  await onboard(operator, 'operator')

  if (fullBranding) {
    const sidebar = operator.getByRole('navigation', { name: 'Sidebar' })
    await expect(
      sidebar.getByText('E2E Markets', { exact: true })
    ).toBeVisible()
    await expect(sidebar.locator(BRANDING_LOGO)).toBeVisible()
    await expect(operator.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      'Browse all questions'
    )
    await sidebar.getByRole('link', { name: 'Notifications' }).click()
    await expect(operator).toHaveURL(/\/notifications/)
    await expect(
      sidebar.getByText('E2E Markets', { exact: true })
    ).toBeVisible()
    await expect(sidebar.locator(BRANDING_LOGO)).toBeVisible()
    await expect(operator.locator('link[rel="icon"]')).toHaveAttribute(
      'href',
      '/media/branding/favicon'
    )
    await sidebar.getByRole('link', { name: 'Browse' }).click()
    await expect(operator).toHaveURL(/\/home/)
  }

  await test.step('keeps home search loaded when the signed-in User arrives', async () => {
    // Keep the session cookie and start with no cached User.
    const freshHome = await browser.newPage({
      storageState: {
        cookies: await operator.context().cookies(),
        origins: [],
      },
    })
    freshHome.on('pageerror', (error) => pageErrors.push(error.message))
    let finishLoadingUser!: () => void
    const waitForSearch = new Promise<void>((resolve) => {
      finishLoadingUser = resolve
    })
    const privateUserRequest = (url: URL) =>
      url.pathname === '/api/v0/me/private'
    await freshHome.route(privateUserRequest, async (route) => {
      await waitForSearch
      await route.continue()
    })
    try {
      await freshHome.goto('/home')
      const anonymousResults = freshHome.locator(
        '#browse-anonymous-search-results'
      )
      await expect(
        anonymousResults.getByText('No questions yet.')
      ).toBeVisible()
      const signedInSearch = freshHome.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/search-markets-full' &&
          response.ok(),
        { timeout: 10_000 }
      )
      finishLoadingUser()
      await signedInSearch
      const signedInResults = freshHome.locator(
        '[id^="browse-"][id$="-search-results"]:not([id^="browse-anonymous-"])'
      )
      await expect(signedInResults.getByText('No questions yet.')).toBeVisible()
    } finally {
      finishLoadingUser()
      await freshHome.unrouteAll({ behavior: 'wait' })
      await freshHome.close()
    }
  })

  // An API key made in Settings works for scripts until it is deleted.
  await operator.goto('/operator?tab=account%20settings')
  await operator.getByLabel('Name for a new API key').fill('e2e')
  await operator.getByRole('button', { name: 'Make a key' }).click()
  const key = await operator
    .getByLabel('New API key', { exact: true })
    .inputValue()
  expect(key).toMatch(/^mf_/)
  await operator.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
    document.queryCommandSupported = (command) => command === 'copy'
    document.execCommand = (command) => command === 'copy'
  })
  await operator.getByRole('button', { name: 'Copy API key' }).click()
  await expect(operator.getByText('Copied to clipboard')).toBeVisible()

  await operator.evaluate(() => {
    document.execCommand = () => {
      throw new Error('Clipboard denied')
    }
  })
  operator.once('dialog', async (dialog) => {
    await dialog.accept(dialog.defaultValue())
  })
  await operator.getByRole('button', { name: 'Copy API key' }).click()
  await expect(
    operator.getByText(
      'Clipboard unavailable. Select the key to copy it manually.'
    )
  ).toBeVisible()
  await expect(operator.getByLabel('New API key', { exact: true })).toHaveValue(
    key
  )
  const asKey = () =>
    request.get('/api/v0/me', { headers: { authorization: `Key ${key}` } })
  expect((await (await asKey()).json()).username).toBe('operator')
  await operator.getByRole('button', { name: 'Done' }).click()
  await operator.getByRole('button', { name: 'Delete the key e2e' }).click()
  await operator.getByRole('button', { name: 'Delete key' }).click()
  await expect(
    operator.getByRole('button', { name: 'Delete the key e2e' })
  ).toBeHidden()
  expect((await asKey()).status()).toBe(401)

  // Invite the member.
  await operator.goto('/admin/invitations')
  await test.step('invitation controls fit at desktop and mobile widths', async () => {
    const originalViewport = operator.viewportSize()
    if (!originalViewport) throw new Error('Expected the configured viewport')
    const form = operator.locator('form').filter({
      has: operator.getByLabel('Email', { exact: true }),
    })

    try {
      for (const { viewport, stacked } of [
        { viewport: { width: 1399, height: 1052 }, stacked: false },
        { viewport: { width: 390, height: 844 }, stacked: true },
      ]) {
        await operator.setViewportSize(viewport)
        await expect(form).toBeVisible()
        const { left, right, controls } = await form.evaluate((form) => {
          const { left, right } = form.getBoundingClientRect()
          const controls = Array.from(
            form.querySelectorAll('input, select, button[type="submit"]'),
            (element) => {
              const { left, right, top, bottom } =
                element.getBoundingClientRect()
              return { left, right, top, bottom }
            }
          )
          return { left, right, controls }
        })

        expect(controls).toHaveLength(4)
        for (const [index, control] of controls.entries()) {
          expect(control.left).toBeGreaterThanOrEqual(left)
          expect(control.right).toBeLessThanOrEqual(
            Math.min(right, viewport.width)
          )
          const previous = controls[index - 1]
          if (!previous) continue
          if (stacked) {
            expect(control.top).toBeGreaterThanOrEqual(previous.bottom)
          } else {
            expect(control.left).toBeGreaterThanOrEqual(previous.right)
            expect(control.top).toBeCloseTo(previous.top, 0)
          }
        }
      }
    } finally {
      await operator.setViewportSize(originalViewport)
    }
  })
  await fillUntilEnabled(operator, 'Email', MEMBER, 'Invite')
  await operator.getByRole('button', { name: 'Invite' }).click()
  await expect(
    operator.getByText(
      'Invitation created. The email was written to Workers Logs.'
    )
  ).toBeVisible()
  await operator.getByRole('button', { name: 'Re-send' }).click()
  await expect(
    operator.getByText('Invitation email written to Workers Logs.')
  ).toBeVisible()

  await test.step('the create page sits idle', async () => {
    // /create once re-rendered without end from the moment it loaded (see
    // "React rules" in AGENTS.md). Left alone, it leaves the main thread idle.
    await operator.goto('/create')
    await expect(
      operator.getByPlaceholder("What's your question?")
    ).toBeVisible()
    await expect(operator.locator(DESCRIPTION_EDITOR)).toBeVisible()
    const cdp = await operator.context().newCDPSession(operator)
    try {
      await cdp.send('Performance.enable')
      const taskSeconds = async () => {
        const { metrics } = await cdp.send('Performance.getMetrics')
        const value = metrics.find((m) => m.name === 'TaskDuration')?.value
        if (value === undefined || !Number.isFinite(value)) {
          throw new Error('Chromium did not report a finite TaskDuration')
        }
        return value
      }
      // Allow any remaining startup work (requests, fonts) to finish.
      await operator.waitForTimeout(1000)
      const before = await taskSeconds()
      await operator.waitForTimeout(2000)
      const busy = (await taskSeconds()) - before
      // The loop kept the main thread busy for about 1.9 s of every 2 s.
      expect(busy, `main thread busy ${busy.toFixed(3)} s of 2 s`).toBeLessThan(
        0.3
      )
    } finally {
      await cdp.detach()
    }
  })

  await test.step('shows the current timezone in the same create tab', async () => {
    const client = await operator.context().newCDPSession(operator)
    const label = operator.getByText(/Times are shown in your local timezone/)
    try {
      await client.send('Emulation.setTimezoneOverride', {
        timezoneId: 'America/Los_Angeles',
      })
      await operator.getByRole('button', { name: /^close date/i }).click()
      await operator.getByRole('radio', { name: 'A day', exact: true }).click()
      await expect(label).toHaveText(/\(P[DS]T\)/)

      await client.send('Emulation.setTimezoneOverride', {
        timezoneId: 'Asia/Tokyo',
      })
      await operator.getByRole('radio', { name: 'A week', exact: true }).click()
      await expect(label).toHaveText(/\(GMT\+9\)/)
      await operator.getByRole('button', { name: 'Done', exact: true }).click()
    } finally {
      await client.send('Emulation.setTimezoneOverride', { timezoneId: '' })
      await client.detach()
    }
  })

  await test.step('flushes a pending draft on client navigation and saves image-only drafts', async () => {
    const editor = operator.locator(DESCRIPTION_EDITOR)
    const storageKey = 'text new-contract-description'
    const readDraft = () =>
      operator.evaluate((key) => localStorage.getItem(key), storageKey)
    await editor.fill('Saved prefix')
    await expect.poll(readDraft).toContain('Saved prefix')

    await setPendingDescription(operator, '<p>Saved prefix and final edits</p>')
    expect(await readDraft()).not.toContain('and final edits')
    await operator
      .getByRole('navigation', { name: 'Sidebar' })
      .getByRole('link', { name: 'Browse' })
      .click()
    await expect(operator).toHaveURL(/\/home$/)
    // Saves reach localStorage in a batch a moment later.
    await expect.poll(readDraft).toContain('Saved prefix and final edits')
    await operator.goto('/create')
    await expect(editor).toHaveText('Saved prefix and final edits')

    await setPendingDescription(
      operator,
      '<img src="/logo.png" alt="Draft image">'
    )
    await operator
      .getByRole('navigation', { name: 'Sidebar' })
      .getByRole('link', { name: 'Browse' })
      .click()
    await expect(operator).toHaveURL(/\/home$/)
    await expect.poll(readDraft).toContain('Draft image')
    await operator.goto('/create')
    await expect(editor.getByRole('img', { name: 'Draft image' })).toBeVisible()

    await editor.evaluate((element) => {
      const { editor } = element as unknown as {
        editor: { commands: { clearContent: () => void } }
      }
      editor.commands.clearContent()
    })
    expect(await readDraft()).toBeNull()

    await operator
      .getByPlaceholder("What's your question?")
      .fill('Does publishing clear the draft?')
    await setPendingDescription(operator, '<p>Published description</p>')
    await operator.getByRole('button', { name: /^Create for / }).click()
    await expect(operator).toHaveURL(
      /\/operator\/does-publishing-clear-the-draft/
    )
    await expect(
      operator
        .getByText('Does publishing clear the draft?', { exact: true })
        .first()
    ).toBeVisible()
    expect(await readDraft()).toBeNull()
    expect(
      await operator.evaluate(() => localStorage.getItem('new-contract-form'))
    ).toBeNull()
  })

  // A market, made through the API as the signed-in Operator.
  const created = await operator.evaluate(async () => {
    const response = await fetch('/api/v0/market', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        question: 'Will the end-to-end test pass?',
        outcomeType: 'BINARY',
        initialProb: 50,
        liquidityTier: 100,
        descriptionJson: JSON.stringify({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Open the leaderboard',
                  marks: [
                    { type: 'spoiler' },
                    { type: 'link', attrs: { href: '/leaderboards' } },
                  ],
                },
              ],
            },
          ],
        }),
      }),
    })
    return { status: response.status, body: await response.json() }
  })
  expect(created.status, JSON.stringify(created.body)).toBe(200)
  const marketPath = new URL(created.body.url, 'http://x').pathname
  await operator.goto(marketPath)
  await expect(
    operator.getByText('Will the end-to-end test pass?').first()
  ).toBeVisible()

  // The member opens the market, signs in with the email's link, joins,
  // lands back on the market and bets.
  const requestPage = await open()
  await requestPage.goto(marketPath)
  await expect(requestPage).toHaveURL(/\/sign-in\?next=/)
  const seen = codesSentTo(MEMBER)
  await fillUntilEnabled(requestPage, 'Email', MEMBER, 'Email me a code')
  await requestPage.getByRole('button', { name: 'Email me a code' }).click()
  const link = await nextLink(MEMBER, seen)
  expect(new URL(link).search).toBe('')

  const member = await requestPage.context().newPage()
  member.on('pageerror', (error) => pageErrors.push(error.message))
  await member.goto(link)
  await requestPage.close()
  await expect(member).toHaveURL(/\/onboarding\?next=/)
  await fillUntilEnabled(member, 'Username', 'invite', 'Join')
  await member.getByRole('button', { name: 'Join' }).click()
  await expect(member).toHaveURL((url) => url.pathname === marketPath)

  await test.step('signing in leaves no sign-in page to go back to', async () => {
    await expectFirstPageOfTab(member)
    await expect(
      member.getByRole('link', { name: 'Back to home' })
    ).toBeVisible()
    await member.goBack()
    await expect(member).not.toHaveURL(/\/(sign-in|onboarding)/)
    // A member who opens a sign-in step anyway is sent on.
    await member.goto(`/sign-in?next=${encodeURIComponent(marketPath)}`)
    await expect(member).toHaveURL((url) => url.pathname === marketPath)
    await member.goto('/onboarding')
    await expect(member).toHaveURL(/\/home$/)
    await member.goto(marketPath)
  })

  await member.getByRole('button', { name: 'Bet YES' }).click()
  await member.getByRole('textbox', { name: 'Bet amount' }).fill('100')
  await member.getByRole('button', { name: /^Buy YES to win/ }).click()

  // The Operator's page, open all along, shows the price the bet moved.
  await expect(operator.getByText(/^(5[1-9]|[6-9]\d)%$/).first()).toBeVisible()

  await test.step('updates an open binary Holders tab after a sale and buy', async () => {
    await operator.getByRole('tab', { name: /Holders?$/ }).click()
    await expect(
      operator.getByRole('tab', { name: '1 Holder', exact: true })
    ).toBeVisible()
    const sold = await member.request.post(
      `/api/v0/market/${created.body.id}/sell`,
      {
        data: { outcome: 'YES' },
      }
    )
    expect(sold.ok(), await sold.text()).toBe(true)
    await expect(
      operator.getByRole('tab', { name: 'Holders', exact: true })
    ).toBeVisible()
    const bought = await member.request.post('/api/v0/bet', {
      data: { contractId: created.body.id, outcome: 'YES', amount: 20 },
    })
    expect(bought.ok(), await bought.text()).toBe(true)
    await expect(
      operator.getByRole('tab', { name: '1 Holder', exact: true })
    ).toBeVisible()
  })

  const spoiler = operator.getByRole('button', { name: 'Show spoiler' })
  await spoiler.focus()
  await operator.keyboard.press('Enter')
  const spoilerLink = operator.getByRole('link', {
    name: 'Open the leaderboard',
  })
  await spoilerLink.focus()
  await operator.keyboard.press('Enter')
  await expect(operator).toHaveURL(/\/leaderboards$/)

  await test.step('updates multiple-choice counts when the answer IDs stay the same', async () => {
    const response = await operator.request.post('/api/v0/market', {
      data: {
        question: 'Which color will have two holders?',
        outcomeType: 'MULTIPLE_CHOICE',
        answers: ['Red', 'Blue', 'Green'],
        addAnswersMode: 'DISABLED',
        shouldAnswersSumToOne: true,
        liquidityTier: 100,
      },
    })
    expect(response.ok(), await response.text()).toBe(true)
    const market = await response.json()
    const marketDetail = await operator.request.get(
      `/api/v0/market/${market.id}`
    )
    expect(marketDetail.ok(), await marketDetail.text()).toBe(true)
    const { answers } = await marketDetail.json()
    const blue = answers.find(
      (answer: { text: string }) => answer.text === 'Blue'
    )
    const trade = {
      data: {
        contractId: market.id,
        answerId: blue.id,
        outcome: 'YES',
        amount: 20,
      },
    }
    const firstBet = await operator.request.post('/api/v0/bet', trade)
    expect(firstBet.ok(), await firstBet.text()).toBe(true)
    await operator.goto(new URL(market.url, 'http://x').pathname)
    await operator.getByRole('tab', { name: /Holders?$/ }).click()
    await expect(
      operator.getByRole('tab', { name: '1 Holder', exact: true })
    ).toBeVisible()
    const holders = operator.getByRole('tabpanel', { name: /Holder/ })
    await expect(
      holders.getByRole('button', { name: 'Blue (1)' })
    ).toBeVisible()

    const secondBet = await member.request.post('/api/v0/bet', trade)
    expect(secondBet.ok(), await secondBet.text()).toBe(true)
    await expect(
      operator.getByRole('tab', { name: '2 Holders', exact: true })
    ).toBeVisible()
    await expect(
      holders.getByRole('button', { name: 'Blue (2)' })
    ).toBeVisible()
  })

  const secondAdmin = await open()
  await checkInvitationPolicy(operator, secondAdmin, member)

  await test.step('Home and sidebar balances update together after a trade', async () => {
    const home = await member.context().newPage()
    try {
      await home.goto('/home')
      const balance = home
        .locator('dl')
        .filter({ hasText: 'Balance' })
        .locator('dd')
      const profile = home
        .getByRole('navigation', { name: 'Sidebar' })
        .locator('a[href="/invite"]')
      const formattedBalance = async () => {
        const response = await home.request.get('/api/v0/me')
        expect(response.ok()).toBe(true)
        const { balance } = await response.json()
        return Math.floor(balance + 1e-11).toLocaleString('en-US')
      }
      const before = await formattedBalance()
      await expect(balance).toHaveText(before)
      await expect(profile).toContainText(before)

      await member.goto(marketPath)
      await member.getByRole('button', { name: 'Bet YES' }).click()
      await member.getByRole('textbox', { name: 'Bet amount' }).fill('10')
      await member.getByRole('button', { name: /^Buy YES to win/ }).click()
      await expect.poll(formattedBalance).not.toBe(before)
      await home.bringToFront()
      const after = await formattedBalance()
      await expect(balance).toHaveText(after)
      await expect(profile).toContainText(after)
    } finally {
      await home.close()
    }
  })

  await test.step('Browse hides the topic row below ten current market results', async () => {
    const results = (url: URL) => url.pathname === '/api/search-markets-full'
    const response = await operator.request.get('/api/search-markets-full', {
      params: { term: 'Will the end-to-end test pass?' },
    })
    expect(response.ok()).toBe(true)
    const [market] = await response.json()
    expect(market.id).toBe(created.body.id)

    let releaseResults!: () => void
    const holdResults = new Promise<void>((resolve) => {
      releaseResults = resolve
    })
    await operator.route(results, async (route) => {
      const params = new URL(route.request().url()).searchParams
      const term = params.get('term')
      if (term === 'ten markets') await holdResults
      const count = params.get('gids')
        ? 1
        : term === 'ten markets'
        ? 10
        : term === 'nine markets'
        ? 9
        : 0
      await route.fulfill({
        json: Array.from({ length: count }, (_, i) => ({
          ...market,
          id: `${market.id}-${i}`,
          question: `Browse fixture ${i + 1}`,
        })),
      })
    })
    try {
      await operator.goto('/home')
      const search = operator.getByRole('combobox', {
        name: 'Search questions, users, and topics',
      })
      const politics = operator.getByRole('button', {
        name: 'Politics',
        exact: true,
      })
      await expect(operator.getByText('No questions yet.')).toBeVisible()
      await expect(politics).toHaveCount(0)
      await search.fill('nine markets')
      await expect(
        operator.getByText('Browse fixture 9', { exact: true })
      ).toBeVisible()
      await expect(politics).toHaveCount(0)

      const tenRequested = operator.waitForRequest((request) => {
        const url = new URL(request.url())
        return results(url) && url.searchParams.get('term') === 'ten markets'
      })
      await search.fill('ten markets')
      await tenRequested
      await expect(politics).toHaveCount(0)
      releaseResults()
      await expect(
        operator.getByText('Browse fixture 10', { exact: true })
      ).toBeVisible()
      await politics.click()
      await expect(
        operator.getByText('Browse fixture 1', { exact: true })
      ).toBeVisible()
      await expect(
        operator.getByText('Browse fixture 2', { exact: true })
      ).toHaveCount(0)
      await expect(politics).toHaveCount(0)
      await operator.getByRole('button', { name: 'Clear topic filter' }).click()
      await expect(politics).toBeVisible()
      await expect(search).toHaveValue('ten markets')
    } finally {
      releaseResults()
      await operator.unroute(results)
    }
  })

  await test.step('Net worth explains its balance and position snapshot', async () => {
    const endpoint = (url: URL) =>
      url.pathname.endsWith('/get-daily-changed-metrics-and-contracts')
    await operator.route(endpoint, (route) =>
      route.fulfill({
        json: {
          balance: 965,
          manaInvestmentValue: 13,
          manaProfit: 3,
          manaMetrics: [],
          contracts: [],
        },
      })
    )
    try {
      await operator.goto('/home')
      const netWorth = operator.getByRole('button', { name: /Net worth/i })
      await expect(netWorth).toContainText('978')
      await expect(netWorth).toContainText('+3')
      await netWorth.click()
      const details = operator.getByRole('dialog')
      await expect(details.getByText('Balance at last refresh')).toBeVisible()
      await expect(
        details.getByText('Position value after loans')
      ).toBeVisible()
      await expect(details.locator('dd')).toHaveText([/965$/, /13$/])
    } finally {
      await operator.unroute(endpoint)
    }
  })

  await test.step('page headers and account actions work at both widths', async () => {
    for (const [width, padding] of [
      [1364, '24px'],
      [390, '16px'],
    ] as const) {
      await operator.setViewportSize({ width, height: 844 })
      await operator.goto('/notifications')
      const notifications = operator.getByRole('heading', {
        name: 'Notifications',
        exact: true,
      })
      await expect(notifications).toBeVisible()
      await expect(notifications.locator('..')).toHaveCSS(
        'padding-top',
        padding
      )
      if (width === 390) {
        await operator.getByRole('button', { name: 'More menu' }).click()
        const drawer = operator.getByRole('dialog')
        await expect(
          drawer.getByRole('link', { name: 'Leagues' })
        ).toHaveAttribute('href', '/leagues')
        await expect(
          drawer.getByRole('link', { name: 'Explore' })
        ).toHaveAttribute('href', '/explore')
        await expect(
          drawer.getByRole('link', { name: 'Create a market' })
        ).toHaveAttribute('href', '/create')
        await drawer.getByRole('link', { name: 'Invites' }).click()
      } else {
        const sidebar = operator.getByRole('navigation', { name: 'Sidebar' })
        await expect(
          sidebar.getByRole('button', { name: 'More', exact: true })
        ).toHaveCount(0)
        await sidebar.getByRole('link', { name: 'Invites' }).click()
      }
      const invitations = operator.getByRole('heading', {
        name: 'Invitations',
        exact: true,
      })
      await expect(invitations).toBeVisible()
      await expect(invitations.locator('..')).toHaveCSS('padding-top', padding)
    }

    await operator.goto('/invite?tab=account')
    await expect(
      operator.getByRole('tab', { name: 'Achievements' })
    ).toBeVisible()
    await expect(
      operator.getByRole('tab', { name: 'Account', exact: true })
    ).toHaveCount(0)
    await operator.goto('/operator')
    await operator.getByRole('tab', { name: 'Account', exact: true }).click()
    const theme = operator.getByRole('combobox', { name: 'Theme' })
    await theme.selectOption('dark')
    await expect(operator.locator('html')).toHaveClass(/\bdark\b/)
    await operator.reload()
    await expect(theme).toHaveValue('dark')
    await operator
      .getByRole('tabpanel', { name: 'Account' })
      .getByRole('link', { name: 'Explore' })
      .click()
    await expect(operator).toHaveURL(/\/explore$/)
    await operator.setViewportSize({ width: 1364, height: 844 })
    await operator.goto('/operator?tab=account')
    await operator
      .getByRole('button', { name: 'Sign out', exact: true })
      .click()
    await expect(operator).toHaveURL(/\/sign-in$/)
  })

  expect(pageErrors).toEqual([])
})

// A session cookie the API no longer accepts (revoked, its User
// deactivated, the auth secret rotated) gets through the Worker's page gate,
// which only sees that there is one. The page clears it and goes to sign-in,
// rather than going round between / and /home.
test('a session that has ended goes to sign-in, cleared', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext()
  await context.addCookies([
    { name: 'maniflare.session_token', value: 'ended.session', url: baseURL! },
  ])
  const page = await context.newPage()
  await page.goto('/home')
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fhome$/)
  const cookies = await context.cookies()
  expect(cookies.map((c) => c.name)).not.toContain('maniflare.session_token')
})

test('pages carry the security headers', async ({ request }) => {
  const res = await request.get('/sign-in')
  expect(res.ok()).toBe(true)
  const headers = res.headers()
  expect(headers['content-security-policy']).toBe("frame-ancestors 'self'")
  expect(headers['x-content-type-options']).toBe('nosniff')
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
  expect(headers['strict-transport-security']).toBe('max-age=31536000')
})

async function checkInvitationPolicy(operator: Page, admin: Page, user: Page) {
  const adminEmail = 'policy-admin@e2e.test'
  const nomineeEmail = 'policy-nominee@e2e.test'
  const response = await operator.request.post('/api/admin-create-invitation', {
    data: { email: adminEmail, role: 'admin', send: false },
  })
  expect(response.ok(), await response.text()).toBe(true)
  // Opening a page signed out, typing the code and onboarding lands on that
  // page, with nothing of the sign-in steps behind it.
  await signIn(admin, adminEmail, '/operator')
  await onboard(admin, 'policy_admin', /\/operator$/)
  await expectFirstPageOfTab(admin)

  const updatePolicy = async (by: Page, policy: string) => {
    const response = await by.request.post(
      '/api/admin-update-invitation-settings',
      {
        data: { policy },
      }
    )
    expect(response.ok(), await response.text()).toBe(true)
  }

  await test.step('saving Mana keeps another Admin’s policy change', async () => {
    await updatePolicy(operator, 'users')
    await operator.bringToFront()
    await expect(async () => {
      await operator.goto('/admin/invitations')
      await expect(operator.getByLabel('Who can invite')).toHaveValue('users', {
        timeout: 5_000,
      })
    }).toPass({ timeout: 20_000 })
    await operator.getByLabel('Their starting mana').fill('12.345')
    await updatePolicy(admin, 'admins')
    await operator.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(operator.getByRole('status').getByText('Saved.')).toBeVisible()
    const settings = await admin.request.get('/api/get-invitation-settings')
    expect(await settings.json()).toEqual({
      policy: 'admins',
      startingMana: 12.345,
    })
  })

  await test.step('a stale Nominate button asks the user to review the new action', async () => {
    await updatePolicy(admin, 'approval')
    await user.goto('/me/invitations')
    await expect(user.getByText(/12\.345/)).toBeVisible()
    await fillUntilEnabled(user, 'Email', nomineeEmail, 'Nominate')
    await updatePolicy(admin, 'users')
    await user.getByRole('button', { name: 'Nominate', exact: true }).click()
    await expect(
      user.getByRole('status').getByText(/Invitation permissions changed/)
    ).toBeVisible()
    await expect(
      user.getByRole('button', { name: 'Invite', exact: true })
    ).toBeEnabled()
    await expect(user.getByLabel('Email')).toHaveValue(nomineeEmail)
    const mine = await user.request.get('/api/my-invitations')
    expect(await mine.json()).toMatchObject({
      invitations: [],
      nominations: [],
    })
  })

  await test.step('following a notification opens the refreshed nomination queue', async () => {
    await updatePolicy(admin, 'approval')
    await operator.goto('/admin/invitations')
    await expect(operator.getByText('No nominations yet.')).toBeVisible()
    await operator
      .getByRole('navigation', { name: 'Sidebar' })
      .getByRole('link', { name: /Notifications$/ })
      .click()
    await expect(operator).toHaveURL(/\/notifications/)
    await user.reload()
    await fillUntilEnabled(user, 'Email', nomineeEmail, 'Nominate')
    await user.getByRole('button', { name: 'Nominate', exact: true }).click()
    await expect(user.getByText(/An Admin will decide/)).toBeVisible()
    await expect(
      operator.getByText(nomineeEmail, { exact: true })
    ).toBeVisible()
    await operator
      .getByRole('link', { name: 'Open notification' })
      .and(operator.locator('a[href="/admin/invitations"]'))
      .click()
    await expect(operator).toHaveURL(/\/admin\/invitations/)
    await expect(
      operator.getByText(nomineeEmail, { exact: true })
    ).toBeVisible()
    await expect(
      operator.getByRole('button', { name: 'Approve' })
    ).toBeEnabled()
  })

  await test.step('the legacy profile and existing nomination have separate destinations', async () => {
    await updatePolicy(admin, 'admins')
    await user.goto('/invite')
    await expect(
      user.getByText('@invite', { exact: true }).first()
    ).toBeVisible()
    await user
      .getByRole('navigation', { name: 'Sidebar' })
      .getByRole('link', { name: 'Invites', exact: true })
      .click()
    await expect(user).toHaveURL(/\/me\/invitations/)
    await expect(user.getByText(nomineeEmail, { exact: true })).toBeVisible()
    await expect(user.getByRole('button', { name: 'Withdraw' })).toBeEnabled()
  })

  await test.step('a User can revoke a pending Invitation after policy blocks Re-send', async () => {
    await updatePolicy(admin, 'users')
    const response = await user.request.post('/api/create-invitation', {
      data: { email: 'policy-resend@e2e.test', expectedMode: 'direct' },
    })
    expect(response.ok(), await response.text()).toBe(true)
    await user.reload()
    const resend = user.getByRole('button', { name: 'Re-send', exact: true })
    const revoke = user.getByRole('button', { name: 'Revoke', exact: true })
    await expect(resend).toBeEnabled()

    await updatePolicy(admin, 'admins')
    await user.reload()
    await expect(resend).toBeHidden()
    await expect(revoke).toBeEnabled()
    await revoke.click()
    await expect(user.getByText('revoked', { exact: true })).toBeVisible()
  })
}
