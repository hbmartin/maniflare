import {
  expect,
  test,
  type Locator,
  type Page,
  type Request,
  type Route,
} from '@playwright/test'

import {
  codesSentTo,
  invitationsSentTo,
  nextCode,
  nextInvitationLink,
} from './codes'
import { expectPageIdle } from './idle'
import { withoutWebGL } from './webgl'

// The instance end to end: the Operator signs in with a logged code and
// onboards, invites a member, and creates a market; the member signs in with
// the invitation email's link, onboards and bets; the Operator's
// open page shows the bet live.

const OPERATOR = 'operator@e2e.test'
const MEMBER = 'member@e2e.test'
const BRANDING_LOGO = 'img[src$="/media/branding/logo"]'
const DESCRIPTION_EDITOR = '.ProseMirror[contenteditable="true"]'
const PRIVATE_PROFILE = (url: URL) => url.pathname === '/api/v0/me/private'

async function watchAuthPrompts(page: Page) {
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const found = Array.from(document.querySelectorAll('button, a')).some(
        (element) =>
          /^sign (?:in|up)(?: to .+)?$/i.test(element.textContent?.trim() ?? '')
      )
      if (found) {
        document.documentElement.dataset.sawAuthPrompt = 'true'
        observer.disconnect()
      }
    })
    observer.observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
    })
  })
}

const expectNoAuthPrompt = (page: Page) =>
  expect(page.locator('html')).not.toHaveAttribute(
    'data-saw-auth-prompt',
    'true'
  )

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
    const background = signInPage.getByTestId('auth-background')
    await expect(background).toHaveCSS('background-image', /radial-gradient/)
    await expect(background.locator('canvas')).toHaveCount(0)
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

      await button.hover()
      await expect(button.locator('canvas')).toBeVisible()
      const [text, gradient, accent] = await button
        .locator('[data-slot="sign-in-submit-face"]')
        .evaluate((face) => {
          const style = getComputedStyle(face)
          // The accent's solid shades, as the browser resolves them.
          const accent = ['from', 'via', 'to'].map((stop) => {
            const probe = document.createElement('div')
            probe.style.backgroundColor = `rgb(var(--color-primary-solid-${stop}))`
            document.body.append(probe)
            const color = getComputedStyle(probe).backgroundColor
            probe.remove()
            return color
          })
          return [style.color, style.backgroundImage, accent] as const
        })
      const colors = gradient.match(/rgb\([^)]+\)/g) ?? []
      // The button follows the instance's accent, not the default blue.
      expect(colors).toEqual(accent)
      expect(colors[0]).not.toBe('rgb(30, 64, 175)')
      for (const color of colors)
        expect(contrastRatio(text, color)).toBeGreaterThanOrEqual(4.5)

      await page.mouse.move(0, 0)
      await expect(button.locator('canvas')).toHaveCount(0)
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

// One Invitation's row on /admin/invitations. Other specs leave theirs pending
// too, such as the bootstrap Admin one of a test that stops at onboarding.
const invitationRow = (page: Page, email: string) =>
  page.getByTestId('admin-invitation-row').filter({
    has: page.getByText(email, { exact: true }),
  })

async function signIn(page: Page, email: string, from = '/') {
  await page.goto(from)
  await expect(page).toHaveURL(/\/sign-in/)
  const seen = codesSentTo(email)
  await fillUntilEnabled(page, 'Email', email, 'Email me a code')
  await page.getByRole('button', { name: 'Email me a code' }).click()
  await page.getByLabel('Code').fill(await nextCode(email, seen))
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
  baseURL,
  browser,
  request,
}) => {
  // The whole walk takes over a minute in CI, near the 2-minute default.
  test.slow()
  // Any uncaught error in either page fails the test.
  const pageErrors: string[] = []
  let browserCount = 0
  const open = async () => {
    // Simulate separate visitors instead of sharing one sign-in rate limit.
    const context = await browser.newContext({
      extraHTTPHeaders: { 'cf-connecting-ip': `10.0.0.${++browserCount}` },
    })
    const page = await context.newPage()
    await withoutWebGL(page)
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
  const keyDeleted = operator.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/api/auth/api-key/delete'
  )
  await operator.getByRole('button', { name: 'Delete key' }).click()
  expect((await keyDeleted).ok()).toBe(true)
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
  const previousInvitations = invitationsSentTo(MEMBER)
  await fillUntilEnabled(operator, 'Email', MEMBER, 'Invite')
  await operator.getByRole('button', { name: 'Invite' }).click()
  await expect(
    operator.getByText(
      'Invitation created. The email was written to Workers Logs.'
    )
  ).toBeVisible()
  const memberLink = await nextInvitationLink(MEMBER, previousInvitations)
  const beforeResend = invitationsSentTo(MEMBER)
  const memberInvitation = invitationRow(operator, MEMBER)
  await memberInvitation
    .getByRole('button', { name: 'Re-send', exact: true })
    .click()
  await expect(
    memberInvitation.getByText('Invitation email written to Workers Logs.')
  ).toBeVisible()
  await expect
    .poll(() => invitationsSentTo(MEMBER))
    .toBeGreaterThan(beforeResend)

  await test.step('the create page sits idle', async () => {
    await expectPageIdle(
      operator,
      '/create',
      operator.locator(DESCRIPTION_EDITOR)
    )
    await expect(
      operator.getByPlaceholder("What's your question?")
    ).toBeVisible()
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

  const cookieOnly = {
    cookies: await operator.context().cookies(),
    origins: [],
  }

  await test.step('Home starts signed in and waits for search exclusions', async () => {
    const noJs = await browser.newContext({
      baseURL,
      javaScriptEnabled: false,
      storageState: cookieOnly,
    })
    try {
      const page = await noJs.newPage()
      const response = await page.goto('/home')
      expect(response?.headers()['cache-control']).toContain('no-store')
      await expect(
        page.getByRole('navigation', { name: 'Sidebar' }).getByRole('link', {
          name: 'Notifications',
        })
      ).toBeVisible()
      const data = JSON.parse(
        (await page.locator('#__NEXT_DATA__').textContent()) ?? '{}'
      )
      expect(data.props.pageProps.auth.username).toBe('operator')
      expect(data.props.pageProps.auth).not.toHaveProperty('privateUser')
      await expect(
        page.getByRole('button', { name: /^sign (up|in)$/i })
      ).toHaveCount(0)
    } finally {
      await noJs.close()
    }

    const freshHome = await browser.newPage({
      baseURL,
      storageState: cookieOnly,
    })
    freshHome.on('pageerror', (error) => pageErrors.push(error.message))
    await watchAuthPrompts(freshHome)
    let releaseProfile!: () => void
    const held = new Promise<void>((resolve) => {
      releaseProfile = resolve
    })
    const searchRequests: string[] = []
    freshHome.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/search-markets-full')
        searchRequests.push(request.url())
    })
    await freshHome.route(PRIVATE_PROFILE, async (route) => {
      await held
      const response = await route.fetch()
      const profile = await response.json()
      await route.fulfill({
        response,
        json: { ...profile, blockedContractIds: [created.body.id] },
      })
    })

    try {
      await freshHome.goto('/home')
      await expect(
        freshHome
          .getByRole('navigation', { name: 'Sidebar' })
          .getByRole('link', {
            name: 'Notifications',
          })
      ).toBeVisible()
      await expect(freshHome.getByText('Loading questions…')).toBeVisible()
      expect(searchRequests).toEqual([])

      const firstSearch = freshHome.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/search-markets-full' &&
          response.ok()
      )
      releaseProfile()
      expect(await (await firstSearch).json()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: created.body.id }),
        ])
      )
      const results = freshHome.locator(
        '[id^="browse-"][id$="-search-results"]'
      )
      await expect(
        results.getByText('Does publishing clear the draft?').first()
      ).toBeVisible()
      await expect(
        results.getByText('Will the end-to-end test pass?')
      ).toHaveCount(0)
      await expect(
        freshHome.locator('#browse-anonymous-search-results')
      ).toHaveCount(0)
      await expectNoAuthPrompt(freshHome)

      await expect
        .poll(() =>
          freshHome.evaluate(() => !!localStorage.getItem('CACHED_USER_KEY_V2'))
        )
        .toBe(true)
      const warmHome = await browser.newPage({
        baseURL,
        storageState: await freshHome.context().storageState(),
        viewport: { width: 390, height: 844 },
      })
      try {
        await watchAuthPrompts(warmHome)
        await warmHome.route(PRIVATE_PROFILE, (route) =>
          route.fulfill({
            status: 503,
            json: { message: 'Test profile failure' },
          })
        )
        await warmHome.goto('/home')
        await expect(
          warmHome
            .getByRole('navigation', { name: 'Bottom navigation' })
            .getByRole('link', {
              name: 'Profile',
            })
        ).toBeVisible()
        await expect(
          warmHome.getByText('Could not load your questions.')
        ).toBeVisible()
        await expect(
          warmHome.getByRole('button', { name: 'Reload' })
        ).toBeVisible()
        await expectNoAuthPrompt(warmHome)
      } finally {
        await warmHome.close()
      }
    } finally {
      releaseProfile()
      await freshHome.unrouteAll({ behavior: 'wait' })
      await freshHome.close()
    }
  })

  await test.step('the mobile market keeps auth prompts hidden during session lookup', async () => {
    const coldMarket = await browser.newPage({
      baseURL,
      storageState: cookieOnly,
      viewport: { width: 390, height: 844 },
    })
    let releaseProfile!: () => void
    const held = new Promise<void>((resolve) => {
      releaseProfile = resolve
    })
    try {
      await watchAuthPrompts(coldMarket)
      await coldMarket.route(PRIVATE_PROFILE, async (route) => {
        await held
        await route.continue()
      })
      const profileRequested = coldMarket.waitForRequest((request) =>
        PRIVATE_PROFILE(new URL(request.url()))
      )
      await coldMarket.goto(marketPath)
      await profileRequested
      await expect(
        coldMarket.getByText('Will the end-to-end test pass?').first()
      ).toBeVisible()
      await expect(
        coldMarket.getByRole('button', { name: 'More menu' })
      ).toHaveCount(0)
      releaseProfile()
      await expect(
        coldMarket.getByRole('button', { name: 'More menu' })
      ).toBeVisible()
      await expectNoAuthPrompt(coldMarket)
    } finally {
      releaseProfile()
      await coldMarket.unrouteAll({ behavior: 'wait' })
      await coldMarket.close()
    }
  })

  await test.step('a client navigation to Home clears a rejected session', async () => {
    const tab = await browser.newPage({ baseURL, storageState: cookieOnly })
    try {
      await tab.goto('/browse')
      const sidebar = tab.getByRole('navigation', { name: 'Sidebar' })
      await expect(
        sidebar.getByRole('link', { name: 'Notifications' })
      ).toBeVisible()
      const cookie = cookieOnly.cookies.find(
        ({ name }) => name === 'maniflare.session_token'
      )
      if (!cookie) throw new Error('Expected a signed-in browser')
      await tab.context().addCookies([{ ...cookie, value: 'ended.session' }])

      await sidebar.getByRole('link', { name: 'Browse' }).click()
      await expect(tab).toHaveURL(
        (url) =>
          url.pathname === '/sign-in' &&
          url.searchParams.get('next') === '/home'
      )
      expect(
        (await tab.context().cookies()).map(({ name }) => name)
      ).not.toContain(cookie.name)
    } finally {
      await tab.close()
    }
  })

  // The first invitation, once confirmed, signs in a fresh browser and goes
  // to onboarding.
  const seen = codesSentTo(MEMBER)
  expect(new URL(memberLink).search).toBe('')

  const member = await open()
  await member.emulateMedia({ reducedMotion: 'reduce' })
  await member.bringToFront()
  await member.goto(memberLink)
  await member.getByRole('button', { name: `Sign in as ${MEMBER}` }).click()
  await expect(member).toHaveURL(/\/onboarding$/)
  const inviteeDestination = '/home?from=invitation'
  const inviteeHome = await member.request.get(inviteeDestination, {
    maxRedirects: 0,
  })
  expect(inviteeHome.status()).toBe(307)
  const inviteeRedirect = new URL(inviteeHome.headers().location, baseURL)
  expect(inviteeRedirect.pathname).toBe('/onboarding')
  expect(inviteeRedirect.searchParams.get('next')).toBe(inviteeDestination)
  expect(codesSentTo(MEMBER)).toBe(seen)
  await onboard(member, 'invite')
  await member.evaluate((path) => window.location.replace(path), marketPath)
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

  await test.step('the latest portfolio filter selection persists across tabs', async () => {
    await member.evaluate(() =>
      localStorage.setItem('bets-list-filter', '"closed"')
    )
    const earlier = await member.context().newPage()
    const later = await member.context().newPage()
    try {
      for (const tab of [earlier, later]) {
        await tab.goto('/invite')
        await tab.getByRole('tab', { name: 'Trades', exact: true }).click()
      }
      const closed = (tab: Page) =>
        tab.getByRole('button', { name: 'Closed', exact: true })
      await closed(earlier).click()
      await earlier
        .getByRole('menuitem', { name: 'Limit Orders', exact: true })
        .click()
      await closed(later).click()
      await later.getByRole('menuitem', { name: 'Open', exact: true }).click()

      const saved = await earlier.evaluate(() =>
        localStorage.getItem('portfolio-bet-view')
      )
      expect(JSON.parse(saved ?? 'null')).toEqual({
        showLimitOrders: false,
        filter: 'open',
      })
    } finally {
      await earlier.close()
      await later.close()
    }
  })

  await test.step('the main pages sit idle, with a market and a bet', async () => {
    // In another tab, so the Operator's market page stays open for the steps
    // after this one.
    const tab = await operator.context().newPage()
    tab.on('pageerror', (error) => pageErrors.push(error.message))
    const question = tab.getByText('Will the end-to-end test pass?').first()
    const pages: [string, Locator][] = [
      ['/home', question],
      [marketPath, question],
      ['/operator', tab.getByText('@operator', { exact: true }).first()],
      // Shown once the signed-in notifications have mounted.
      ['/notifications', tab.getByRole('tab', { name: 'General' })],
      ['/explore', question],
      // The member's profile.
      ['/invite', tab.getByText('@invite', { exact: true }).first()],
    ]
    for (const [path, loaded] of pages) {
      await expectPageIdle(tab, path, loaded)
    }
    await tab.close()
  })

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
  const context = await browser.newContext({ baseURL })
  const next = '/home?q=will+it+rain'
  const signedOut = (url: URL) =>
    url.pathname === '/sign-in' && url.searchParams.get('next') === next
  try {
    const missingCookie = await context.request.get(next, { maxRedirects: 0 })
    expect(missingCookie.status()).toBe(302)
    expect(signedOut(new URL(missingCookie.headers().location, baseURL))).toBe(
      true
    )

    await context.addCookies([
      {
        name: 'maniflare.session_token',
        value: 'ended.session',
        url: baseURL!,
      },
    ])
    const page = await context.newPage()
    await page.goto(next)
    await expect(page).toHaveURL(signedOut)
    expect((await context.cookies()).map(({ name }) => name)).not.toContain(
      'maniflare.session_token'
    )
  } finally {
    await context.close()
  }
})

test('clears both rejected session cookie variants from Browse and SSR pages', async ({
  page,
  context,
  baseURL,
}) => {
  const browse = '/browse?f=open'
  const links = '/links?from=old-session'
  const addCookie = (name: string) =>
    context.addCookies([
      {
        name,
        value: 'ended.session',
        domain: new URL(baseURL!).hostname,
        path: '/',
        secure: name.startsWith('__Secure-'),
        httpOnly: true,
      },
    ])
  const expectCleared = async (cookie: string) => {
    expect((await context.cookies()).map(({ name }) => name)).not.toContain(
      cookie
    )
  }

  const names = ['maniflare.session_token', '__Secure-maniflare.session_token']
  for (const cookie of names) {
    await addCookie(cookie)
    const [browseEntry] = await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/browse'
      ),
      page.goto(browse),
    ])
    expect(browseEntry.status()).toBe(200)
    expect((await browseEntry.request().allHeaders()).cookie).toContain(
      `${cookie}=ended.session`
    )
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === '/sign-in' && url.searchParams.get('next') === browse
    )
    await expectCleared(cookie)

    await addCookie(cookie)
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/links'
      ),
      page.goto(links),
    ])
    expect(response.status()).toBe(307)
    expect((await response.request().allHeaders()).cookie).toContain(
      `${cookie}=ended.session`
    )
    const destination = new URL(response.headers().location, baseURL)
    expect(destination.pathname).toBe('/sign-in')
    expect(destination.searchParams.get('next')).toBe(links)
    const cookies = (await response.headersArray())
      .filter(({ name }) => name.toLowerCase() === 'set-cookie')
      .map(({ value }) => value)
    for (const name of names) {
      expect(
        cookies.some(
          (value) =>
            value.startsWith(`${name}=;`) && value.includes('Max-Age=0')
        )
      ).toBe(true)
    }
    await expectCleared(cookie)
  }
})

// A member deactivated while signed in: the API refuses their session with
// a 403 rather than a 401, and the page treats it the same way.
test('a deactivated member goes to sign-in, cleared', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    baseURL,
    extraHTTPHeaders: { 'cf-connecting-ip': '10.0.3.1' },
  })
  try {
    const page = await context.newPage()
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    await signIn(page, 'deactivated@e2e.test')
    await onboard(page, 'deactivated_member')

    // Deactivation revokes the session at once, so the window in which the
    // API still finds it, and says the account is deactivated, is mimicked.
    await page.route(
      (url) => url.pathname === '/api/v0/me',
      (route) =>
        route.fulfill({
          status: 403,
          json: {
            message: 'This account is deactivated',
            details: { deactivated: true },
          },
        })
    )
    await page.goto('/home')
    await expect(page).toHaveURL(
      (url) =>
        url.pathname === '/sign-in' && url.searchParams.get('next') === '/home'
    )
    expect((await context.cookies()).map(({ name }) => name)).not.toContain(
      'maniflare.session_token'
    )
    expect(pageErrors).toEqual([])
  } finally {
    await context.close()
  }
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

test('static files named by their content are cached for a year', async ({
  request,
}) => {
  // Each file must come back itself, not a redirect to sign-in: that page's
  // own Cache-Control would answer for it.
  const direct = { maxRedirects: 0 }
  const html = await (await request.get('/sign-in')).text()
  const scripts = new Set(html.match(/\/_next\/static\/[^"]+\.js/g))
  expect(scripts.size, 'the page loads scripts from /_next/static').toBeTruthy()

  // A source map isn't: it changes under the same name when only line
  // numbers or comments do, so DevTools must ask again. (The polyfills have
  // none.)
  let mapPath: string | undefined
  for (const script of scripts) {
    const res = await request.get(script, direct)
    expect(res.status(), script).toBe(200)
    expect(res.headers()['cache-control'], script).toBe(
      'public, max-age=31536000, immutable'
    )
    const mapName = (await res.text()).match(
      /\/\/# sourceMappingURL=(\S+\.map)\s*$/
    )?.[1]
    if (mapName) {
      mapPath = script.replace(/[^/]+$/, '') + mapName
      break
    }
  }
  expect(mapPath, 'a script names its source map').toBeTruthy()
  const map = await request.get(mapPath!, direct)
  expect(map.status()).toBe(200)
  expect(map.headers()['cache-control']).toBe(
    'public, max-age=0, must-revalidate'
  )

  // Nor is a public file that can change under the same name.
  const logo = await request.get('/favicon.ico', direct)
  expect(logo.status()).toBe(200)
  expect(logo.headers()['content-type']).toMatch(/^image\//)
  expect(logo.headers()['cache-control']).not.toContain('immutable')
})

async function expectInvitesInSidebars(page: Page, visible: boolean) {
  const invites = page
    .getByRole('navigation', { name: 'Sidebar' })
    .getByRole('link', { name: 'Invites', exact: true })
  const check = () =>
    visible
      ? expect(invites).toHaveAttribute('href', '/me/invitations')
      : expect(invites).toHaveCount(0)
  await check()

  const desktopViewport = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  try {
    await page.getByRole('button', { name: 'More menu' }).click()
    const drawer = page.getByRole('dialog')
    await expect(drawer).toBeVisible()
    await check()
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
  } finally {
    await page.setViewportSize(desktopViewport)
  }
}

const MY_INVITATIONS = (url: URL) => url.pathname === '/api/my-invitations'
const INVITATIONS_RESPONSE_TIMEOUT = 10_000

async function myInvitationsRead(page: Page, request?: Request) {
  const response = await page.waitForResponse(
    (response) =>
      request
        ? response.request() === request
        : MY_INVITATIONS(new URL(response.url())),
    { timeout: INVITATIONS_RESPONSE_TIMEOUT }
  )
  expect(
    response.ok(),
    `GET /api/my-invitations returned HTTP ${response.status()}`
  ).toBe(true)
  return response
}

async function withHeldInvitationsRead(
  page: Page,
  check: (hasStarted: () => boolean) => Promise<void>
) {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  let intercepted: Request | undefined
  const handler = async (route: Route) => {
    if (!intercepted) {
      intercepted = route.request()
      await held
    }
    await route.continue()
  }
  await page.route(MY_INVITATIONS, handler)

  let failure: { error: unknown } | undefined
  const rememberFailure = (error: unknown) => {
    failure ??= { error }
  }
  try {
    await check(() => intercepted !== undefined)
  } catch (error) {
    rememberFailure(error)
  } finally {
    // Subscribe before releasing the request. Later reads have their own waiters.
    const answer = intercepted && myInvitationsRead(page, intercepted)
    release()
    await answer?.catch(rememberFailure)
    await page.unroute(MY_INVITATIONS, handler).catch(rememberFailure)
  }
  if (failure) throw failure.error
}

test('the held invitation check removes its route on failure', async ({
  page,
}) => {
  await page.goto('/api/health')
  await page.route(MY_INVITATIONS, (route) => route.fulfill({ status: 204 }))
  const read = () =>
    page.evaluate(async () => (await fetch('/api/my-invitations?')).status)
  const failure = new Error('The sidebar assertion failed')

  await expect(
    withHeldInvitationsRead(page, async () => {
      throw failure
    })
  ).rejects.toBe(failure)
  expect(await read()).toBe(204)

  let intercepted: Promise<number> | undefined
  await expect(
    withHeldInvitationsRead(page, async (hasStarted) => {
      intercepted = read()
      await expect.poll(hasStarted).toBe(true)
      throw failure
    })
  ).rejects.toBe(failure)
  expect(await intercepted).toBe(401)
  expect(await read()).toBe(204)

  await expect(
    withHeldInvitationsRead(page, async (hasStarted) => {
      intercepted = read()
      await expect.poll(hasStarted).toBe(true)
    })
  ).rejects.toThrow('GET /api/my-invitations returned HTTP 401')
  expect(await intercepted).toBe(401)
  expect(await read()).toBe(204)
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
    await user.bringToFront()
    await user.goto('/me/invitations')
    await expect(user.getByText(/12\.345/)).toBeVisible()
    await expectInvitesInSidebars(user, true)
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

  await test.step('Invites stays while a page checks it, and while a nomination is pending', async () => {
    const sidebar = user.getByRole('navigation', { name: 'Sidebar' })
    const profileLink = sidebar.locator('a[href="/invite"]')
    const profile = user.getByText('@invite', { exact: true }).first()
    await user.bringToFront()
    await expectInvitesInSidebars(user, true)

    // The next page shows the last answer while it asks again.
    await withHeldInvitationsRead(user, async (hasStarted) => {
      await profileLink.click()
      await expect(profile).toBeVisible()
      await expect.poll(hasStarted).toBe(true)
      await expectInvitesInSidebars(user, true)
    })

    // Under Admins only, the pending Nomination keeps the way to withdraw it.
    await updatePolicy(admin, 'admins')
    const [read] = await Promise.all([
      myInvitationsRead(user),
      sidebar.getByRole('link', { name: 'Invites', exact: true }).click(),
    ])
    expect(await read.json()).toMatchObject({
      settings: { policy: 'admins' },
    })
    await expect(user).toHaveURL(/\/me\/invitations$/)
    await expectInvitesInSidebars(user, true)
    await expect(user.getByText(nomineeEmail, { exact: true })).toBeVisible()
    await user.getByRole('button', { name: 'Withdraw' }).click()
    await expect(user.getByText('withdrawn', { exact: true })).toBeVisible()

    // With nothing pending, the next page leaves it out.
    await Promise.all([myInvitationsRead(user), profileLink.click()])
    await expect(profile).toBeVisible()
    await expectInvitesInSidebars(user, false)
    await user.goto('/me/invitations')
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
    await expectInvitesInSidebars(user, true)

    await updatePolicy(admin, 'admins')
    await user.reload()
    await expect(resend).toBeHidden()
    await expect(revoke).toBeEnabled()
    await expectInvitesInSidebars(user, true)
    await revoke.click()
    await expect(user.getByText('revoked', { exact: true })).toBeVisible()
  })

  await test.step('Admins and Mods keep Invites under Admins only', async () => {
    await operator.bringToFront()
    await expectInvitesInSidebars(operator, true)

    const me = await user.request.get('/api/v0/me')
    expect(me.ok(), await me.text()).toBe(true)
    const { id: userId } = await me.json()
    const setRole = async (role: 'mod' | null) => {
      const response = await admin.request.post('/api/admin-set-user-role', {
        data: { userId, role },
      })
      expect(response.ok(), await response.text()).toBe(true)
    }
    await setRole('mod')
    try {
      await user.bringToFront()
      await user.reload()
      await expectInvitesInSidebars(user, true)
    } finally {
      await setRole(null)
    }
  })
}
