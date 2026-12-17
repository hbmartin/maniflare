import { expect, test, type Locator, type Page } from '@playwright/test'

import { openMoreMenu } from './navigation'
import { join, signIn } from './ui-members'

const searchEndpoint = (url: URL) => url.pathname === '/api/search-markets-full'
// Followed topics' first page, with the Topics it was read from.
const followedEndpoint = (url: URL) => url.pathname === '/api/search-followed-markets'
const snapshotEndpoint = (url: URL) =>
  url.pathname === '/api/get-daily-changed-metrics-and-contracts'

async function createMarket(page: Page, question: string, groupIds?: string[]) {
  const response = await page.request.post('/api/v0/market', {
    data: {
      question,
      outcomeType: 'BINARY',
      initialProb: 50,
      liquidityTier: 100,
      groupIds,
    },
  })
  expect(response.ok(), await response.text()).toBe(true)
  return (await response.json()) as { id: string }
}

function latch() {
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return { ready, release }
}

test('onboards and edits profiles with only a username', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await signIn(page, 'username-only')
  const username = 'ui_username_only'
  const onboardingUsername = page.getByLabel(/^Username/)
  const editUsername = page.getByLabel('Username', { exact: true })
  const displayNameField = page.getByLabel(/^display name/i)

  await page.goto('/onboarding')
  await expect(onboardingUsername).toBeVisible()
  await expect(displayNameField).toHaveCount(0)
  await expect(
    page.locator('nav[aria-label="Sidebar"], nav[aria-label="Bottom navigation"]')
  ).toHaveCount(0)
  await onboardingUsername.fill(username)
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page).toHaveURL('/')

  await page.goto(`/${username}?tab=edit%20profile`)
  await expect(editUsername).toHaveValue(username)
  await expect(displayNameField).toHaveCount(0)

  await page.goto('/admin/update-user')
  await page.getByPlaceholder('Search by username...').fill(username)
  await page.getByRole('button', { name: /@ui_username_only$/ }).click()
  await expect(editUsername).toHaveValue(username)
  await expect(displayNameField).toHaveCount(0)
  const avatar = page.getByLabel('Custom avatar URL')
  await expect(avatar).toHaveValue('')
  await avatar.fill('not a URL')
  expect(await avatar.evaluate((input: HTMLInputElement) => input.checkValidity())).toBe(false)
  await avatar.clear()
  await page.getByLabel('Bio', { exact: true }).fill('A short bio')
  await page.getByRole('button', { name: 'Update profile', exact: true }).click()
  await expect(page.getByText('Profile updated.')).toBeVisible()
})

test('keeps Live and Leaderboards in sync with the topic URL', async ({ page }) => {
  await signIn(page, 'topic-urls')
  await join(page, 'topic-urls')
  const slowTopic = latch()
  await page.route('**/api/v0/group/slow?*', async (route) => {
    await slowTopic.ready
    await route.fulfill({
      json: { id: 'slow-id', slug: 'slow', name: 'Slow topic' },
    })
  })
  await page.route('**/api/v0/group/fast?*', (route) =>
    route.fulfill({
      json: { id: 'fast-id', slug: 'fast', name: 'Fast topic' },
    })
  )
  try {
    const pending = page.waitForRequest((request) =>
      new URL(request.url()).pathname.endsWith('/group/slow')
    )
    await page.goto('/live?topic=slow&extra=a&extra=b#activity')
    await pending
    await page.evaluate(async () => {
      const { next } = window as Window & {
        next?: {
          router: {
            replace: (
              href: string,
              as: undefined,
              options: { shallow: boolean; scroll: boolean }
            ) => Promise<boolean>
          }
        }
      }
      if (!next) throw new Error('Next.js Pages Router did not start')
      await next.router.replace('/live?topic=fast&extra=a&extra=b#activity', undefined, {
        shallow: true,
        scroll: false,
      })
    })
    await expect(page.getByText('Fast topic activity feed')).toBeVisible()
    const finished = page.waitForResponse((response) =>
      new URL(response.url()).pathname.endsWith('/group/slow')
    )
    slowTopic.release()
    await (await finished).finished()
    await expect(page.getByText('Fast topic activity feed')).toBeVisible()

    await page.getByRole('button', { name: 'Clear topic filter' }).click()
    await expect(page).toHaveURL(
      (url) =>
        !url.searchParams.has('topic') &&
        url.searchParams.getAll('extra').join(',') === 'a,b' &&
        url.hash === '#activity'
    )
    await expect(page.getByText('Club activity feed')).toBeVisible()

    const ranks = page.waitForRequest((request) => {
      const url = new URL(request.url())
      return url.pathname === '/api/v0/leaderboard' && url.searchParams.get('groupId') === 'fast-id'
    })
    await page.goto('/leaderboards?topic=fast')
    await ranks
    await expect(page).toHaveURL(/\/leaderboards\?topic=fast$/)
  } finally {
    slowTopic.release()
  }
})

test('preserves sibling parameters and history for profile and notification controls', async ({
  page,
}) => {
  await signIn(page, 'query-navigation')
  const { id: userId, username } = await join(page, 'query-navigation')
  const market = await createMarket(page, 'Will query navigation retain this trade?')
  const bet = await page.request.post('/api/v0/bet', {
    data: { contractId: market.id, outcome: 'YES', amount: 20 },
  })
  expect(bet.ok(), await bet.text()).toBe(true)

  await page.goto(`/${username}?tab=trades&b=100%25&extra=kept#profile`)
  const betSearch = page.getByPlaceholder('Search your bets')
  await expect(betSearch).toHaveValue('100%')
  const pageDataRequests: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (
      url.pathname.startsWith('/_next/data/') &&
      url.pathname.endsWith(`/${username}.json`) &&
      (url.searchParams.has('b') || url.searchParams.has('tab'))
    ) {
      pageDataRequests.push(url.pathname)
    }
  })
  await betSearch.fill('query navigation')
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === `/${username}` &&
      url.searchParams.get('tab') === 'trades' &&
      url.searchParams.get('b') === 'query navigation' &&
      url.searchParams.get('extra') === 'kept' &&
      url.hash === '#profile'
  )
  await expect(
    page
      .getByRole('tabpanel', { name: 'Bets' })
      .getByText('Will query navigation retain this trade?', { exact: true })
  ).toBeVisible()
  await page.getByRole('tab', { name: 'Achievements' }).click()
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('tab') === 'achievements' &&
      url.searchParams.get('b') === 'query navigation'
  )
  expect(pageDataRequests).toEqual([])

  const time = Date.now()
  await page.route(
    (url) => url.pathname === '/api/get-notifications',
    (route) =>
      route.fulfill({
        json: Array.from({ length: 31 }, (_, index) => ({
          id: `notice-${index}`,
          userId,
          reason: 'on_new_follow',
          createdTime: time - index * 1000,
          isSeen: true,
          sourceId: `follower-${index}`,
          sourceType: 'follow',
          sourceUserName: `Pagination fixture ${index}`,
          sourceUserUsername: `pagination_${index}`,
          sourceUserAvatarUrl: '',
          sourceTitle: `Pagination fixture ${index}`,
          sourceText: '',
        })),
      })
  )
  await page.goto('/inbox?tab=general&p=1&extra=kept')
  // Notifications name people by username.
  const firstItem = page.getByText('pagination_0', { exact: true })
  const lastItem = page.getByText('pagination_30', { exact: true })
  await expect(lastItem).toBeVisible()
  await page.reload()
  await expect(lastItem).toBeVisible()
  await page.getByRole('button', { name: 'Previous page' }).click()
  await expect(page).toHaveURL((url) => url.searchParams.get('p') === '0')
  await expect(firstItem).toBeVisible()
  await page.goBack()
  await expect(lastItem).toBeVisible()
  await page.goForward()
  await expect(firstItem).toBeVisible()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('tab') === 'settings' &&
      url.searchParams.get('p') === '0' &&
      url.searchParams.get('extra') === 'kept'
  )
  await page.goto('/inbox?p=99')
  await expect(lastItem).toBeVisible()
  await expect(page).toHaveURL(/\?p=99$/)
  await page.goto('/inbox?p=1bad')
  await expect(firstItem).toBeVisible()
})

test('old page addresses move permanently to the current ones and keep their query', async ({
  page,
}) => {
  // Signed out, the proxy sends every page to sign-in before Next's redirects run.
  await signIn(page, 'redirects')
  const moved = [
    ['/home', '/'],
    ['/home?t=Following', '/?t=Following'],
    ['/browse?q=rain', '/?q=rain'],
    ['/notifications', '/inbox'],
    ['/notifications?tab=settings', '/inbox?tab=settings'],
    ['/payments', '/send-mana'],
    ['/me/account', '/settings'],
    ['/calculator', '/how-it-works#simulator'],
    ['/someone/calibration', '/someone/performance'],
  ]
  for (const [from, to] of moved) {
    const response = await page.request.get(from, { maxRedirects: 0 })
    expect(response.status(), from).toBe(308)
    expect(response.headers().location, from).toBe(to)
  }
})

test('opens Account from a missing profile on desktop and mobile', async ({ page, request }) => {
  const signedOut = await request.get('/settings', { maxRedirects: 0 })
  expect(signedOut.headers().location).toMatch(/\/sign-in\?next=%2Fsettings$/)
  await signIn(page, 'account')
  const reserved = await page.request.post('/api/createuser', {
    data: { username: '404' },
  })
  expect(reserved.status()).toBe(400)
  expect(await reserved.json()).toMatchObject({
    message: 'That username is reserved',
  })
  await join(page, 'account')
  const rename = await page.request.post('/api/v0/me/update', {
    data: { username: '404' },
  })
  expect(rename.status()).toBe(403)
  expect(await rename.json()).toMatchObject({
    message: 'This username is reserved',
  })

  for (const width of [1364, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/404')
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
    const menu = await openMoreMenu(page)
    for (const [name, href] of [
      ['Leagues', '/leagues'],
      ['Explore', '/explore'],
      ['Topics', '/?t=Topics'],
      ['Members', '/?t=Users'],
      ['Balance & net worth', '/me?tab=summary'],
    ]) {
      await expect(menu.getByRole('link', { name, exact: true })).toHaveAttribute('href', href)
    }
    await menu.getByRole('link', { name: 'Settings', exact: true }).click()
    await expect(menu).toHaveCount(0)
    await expect(page).toHaveURL(/\/settings$/)
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  }

  const theme = page.getByRole('combobox', { name: 'Theme' })
  await theme.selectOption('dark')
  await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  await page.reload()
  await expect(theme).toHaveValue('dark')
  await page.getByRole('main').getByRole('link', { name: 'Explore' }).click()
  await expect(page).toHaveURL(/\/explore$/)
})

async function watchNavigationAnimation(link: Locator) {
  return link.evaluateHandle((control) => {
    const result = { endedOn: '' }
    const finish = (event: Event) => {
      if (!(event.target instanceof SVGElement || event.target instanceof HTMLImageElement)) return
      result.endedOn = location.pathname
      control.removeEventListener('animationend', finish)
    }
    control.addEventListener('animationend', finish)
    return result
  })
}

async function watchBottomBar(bar: Locator) {
  return bar.evaluateHandle((nav) => {
    const bounds = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return [x, y, width, height]
    }
    const measure = () =>
      JSON.stringify({
        bar: bounds(nav),
        slots: Array.from(nav.querySelectorAll('li'), bounds),
      })
    const initial = measure()
    let frames = 0
    let changed = false
    let frame = requestAnimationFrame(check)

    function check() {
      frames++
      changed ||= !nav.isConnected || measure() !== initial
      frame = requestAnimationFrame(check)
    }

    return {
      stop: () => {
        cancelAnimationFrame(frame)
        return { frames, changed: changed || !nav.isConnected || measure() !== initial }
      },
    }
  })
}

test('keeps navigation mounted and animating during desktop and mobile tab switches', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, 'nav')
  const { username } = await join(page, 'nav')
  await page.setViewportSize({ width: 1364, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')

  const sidebar = page.getByRole('navigation', { name: 'Sidebar' })
  const home = sidebar.getByRole('link', { name: 'Markets', exact: true })
  const notifications = sidebar.getByRole('link', { name: /Inbox/ })
  const create = sidebar.getByRole('link', { name: 'Create', exact: true })
  const homeIcon = home.locator('[data-nav-icon="home"]')
  const activeAnimations = (control: Locator) =>
    control.evaluate((element) => element.getAnimations({ subtree: true }).length)
  const sidebarNode = await sidebar.elementHandle()
  const sidebarBox = (await sidebar.boundingBox())!
  const mainBox = (await page.getByRole('main').boundingBox())!

  expect(sidebarBox.x + sidebarBox.width).toBeCloseTo(mainBox.x, 1)
  await expect(home).toHaveAttribute('aria-current', 'page')
  await expect(notifications.locator('[data-nav-icon="bell"]')).toBeVisible()
  await expect(sidebar.getByRole('button', { name: 'More', exact: true })).toBeVisible()
  await home.hover()
  await home.focus()
  expect(await activeAnimations(homeIcon)).toBe(0)

  const bellAnimation = await watchNavigationAnimation(notifications)
  await notifications.press('Enter')
  await expect(page).toHaveURL(/\/inbox$/)
  expect(await sidebar.evaluate((node, handle) => node === handle, sidebarNode)).toBe(true)
  await expect.poll(() => bellAnimation.evaluate((motion) => motion.endedOn)).toBe('/inbox')
  await expect(notifications).toHaveAttribute('aria-current', 'page')

  const createAnimation = await watchNavigationAnimation(create)
  await create.click()
  await expect(page).toHaveURL(/\/create$/)
  expect(await sidebar.evaluate((node, handle) => node === handle, sidebarNode)).toBe(true)
  await expect.poll(() => createAnimation.evaluate((motion) => motion.endedOn)).toBe('/create')
  await expect(page.getByPlaceholder("What's your question?")).toBeFocused()

  const storageState = await page.context().storageState()
  const mobile = await browser.newPage({
    baseURL,
    hasTouch: true,
    viewport: { width: 320, height: 844 },
    storageState,
  })
  try {
    await mobile.emulateMedia({ reducedMotion: 'no-preference' })
    await mobile.goto('/')
    const bar = mobile.getByRole('navigation', { name: 'Bottom navigation' })
    const newBet = bar.getByRole('link', { name: 'Create', exact: true })
    const more = bar.getByRole('button', { name: 'More', exact: true })
    const menuIcon = mobile.locator(
      'nav[aria-label="Bottom navigation"] [data-nav-icon="hamburger-menu"]'
    )
    const drawer = mobile.getByRole('dialog', { name: 'More menu' })
    const mobileHome = bar.getByRole('link', { name: 'Markets', exact: true })
    const myBets = bar.getByRole('link', { name: 'My bets', exact: true })
    const inbox = bar.getByRole('link', { name: /Inbox/ })
    await expect(more).toBeVisible()
    const bounds = (await bar.boundingBox())!
    expect(bounds.height).toBe(64)
    expect(bounds.y + bounds.height).toBe(844)
    for (const [i, control] of [mobileHome, myBets, newBet, inbox, more].entries()) {
      const box = (await control.boundingBox())!
      expect(box.x + box.width / 2).toBeCloseTo((i + 0.5) * 64, 1)
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.width).toBeGreaterThanOrEqual(44)
    }
    await expect(newBet.locator('[data-nav-icon="plus-circled"]')).toBeVisible()

    await more.tap()
    await expect(drawer).toBeVisible()
    await expect(drawer.getByRole('heading', { name: 'More menu' })).toBeVisible()
    await expect.poll(() => activeAnimations(menuIcon)).toBeGreaterThan(0)
    await mobile.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await expect(more).toBeFocused()

    const frames = await watchBottomBar(bar)
    const newBetAnimation = await watchNavigationAnimation(newBet)
    await newBet.tap()
    await expect(mobile).toHaveURL(/\/create$/)
    await expect(mobile.getByPlaceholder("What's your question?")).toBeFocused()
    await expect(more).toBeVisible()
    await expect.poll(() => newBetAnimation.evaluate((motion) => motion.endedOn)).toBe('/create')

    const tradesAnimation = await watchNavigationAnimation(myBets)
    await myBets.tap()
    await expect(mobile).toHaveURL('/me/bets')
    await expect(myBets).toHaveAttribute('aria-current', 'page')
    await expect(mobile.getByRole('heading', { name: 'My bets', exact: true })).toBeVisible()
    await expect(
      mobile.getByRole('heading', { name: 'Your first bet will appear here' })
    ).toBeVisible()
    await expect(mobile.getByRole('link', { name: 'Browse open markets' })).toHaveAttribute(
      'href',
      '/'
    )
    await expect.poll(() => tradesAnimation.evaluate((motion) => motion.endedOn)).toBe('/me/bets')

    await inbox.tap()
    await expect(mobile).toHaveURL(/\/inbox$/)
    await mobileHome.tap()
    await expect(mobile).toHaveURL((url) => url.pathname === '/')
    const samples = await frames.evaluate((watch) => watch.stop())
    expect(samples.frames).toBeGreaterThan(4)
    expect(samples.changed).toBe(false)

    const samePageAnimation = await watchNavigationAnimation(mobileHome)
    await mobileHome.tap()
    await expect.poll(() => samePageAnimation.evaluate((motion) => motion.endedOn)).toBe('/')

    await mobile.emulateMedia({ reducedMotion: 'reduce' })
    await mobile.setViewportSize({ width: 390, height: 844 })
    await mobile.goto('/')
    await expect(mobileHome).toHaveAttribute('aria-current', 'page')
    await more.tap()
    await expect(drawer).toBeVisible()
    await expect(drawer.getByRole('heading', { name: 'More menu' })).toBeVisible()
    expect(await activeAnimations(menuIcon)).toBe(0)
    await drawer.getByRole('button', { name: 'Close menu' }).tap()
    await expect(drawer).toHaveCount(0)
    await newBet.tap()
    await expect(mobile).toHaveURL(/\/create$/)
    expect(await activeAnimations(newBet)).toBe(0)

    await mobile.setViewportSize({ width: 768, height: 844 })
    await mobileHome.tap()
    await expect(mobile).toHaveURL((url) => url.pathname === '/')
    await expect(mobile.getByRole('searchbox', { name: 'Search markets' })).not.toBeFocused()

    await mobile.evaluate(() => {
      const frame = document.createElement('iframe')
      frame.title = 'Navigation embed'
      frame.width = '390'
      frame.src = '/'
      document.body.append(frame)
    })
    const embed = mobile.frameLocator('iframe[title="Navigation embed"]')
    await expect(embed.getByRole('searchbox', { name: 'Search markets' })).toBeVisible()
    await expect(embed.getByRole('navigation', { name: 'Bottom navigation' })).toHaveCount(0)
    await expect(embed.getByRole('button', { name: 'More', exact: true })).toHaveCount(0)
  } finally {
    await mobile.close()
  }

  for (const path of ['/inbox', '/' + username, '/create']) {
    const cold = await browser.newPage({
      baseURL,
      storageState: { cookies: storageState.cookies, origins: [] },
      viewport: { width: 390, height: 844 },
    })
    const auth = latch()
    try {
      await cold.route(
        (url) => url.pathname === '/api/v0/me',
        async (route) => {
          await auth.ready
          await route.continue()
        }
      )
      await cold.goto(path)
      const bar = cold.getByRole('navigation', { name: 'Bottom navigation' })
      await expect(bar).toHaveAttribute('aria-busy', 'true')
      await expect(bar.getByRole('link', { name: 'Markets', exact: true })).toHaveCSS(
        'width',
        '78px'
      )
      await expect(bar.getByRole('link', { name: 'Create', exact: true })).toHaveCount(0)
      const frames = await watchBottomBar(bar)
      auth.release()
      await expect(bar.getByRole('link', { name: 'Create', exact: true })).toBeVisible()
      await expect(bar).not.toHaveAttribute('aria-busy', 'true')
      const samples = await frames.evaluate((watch) => watch.stop())
      expect(samples.changed, path).toBe(false)
    } finally {
      auth.release()
      await cold.close()
    }
  }
})

// Reads the page's styles as a browser without :has() does (Firefox before
// 121): every rule with :has() is gone. With `fallback`, the rules for such
// browsers, `@supports not selector(:has(*))`, then apply.
function withoutHas(fallback: boolean) {
  const rewrite = (rules: CSSRuleList, parent: CSSStyleSheet | CSSGroupingRule) => {
    for (let index = rules.length - 1; index >= 0; index--) {
      const rule = rules[index]
      if (rule instanceof CSSStyleRule && rule.selectorText.includes(':has(')) {
        parent.deleteRule(index)
      } else if (rule instanceof CSSSupportsRule && rule.conditionText.includes(':has(')) {
        if (!/^not\b/.test(rule.conditionText)) parent.deleteRule(index)
        else if (fallback) {
          const css = rule.cssText.replace(/^@supports[^{]*/, '@supports (display: block) ')
          parent.deleteRule(index)
          parent.insertRule(css, index)
        }
      } else if (rule instanceof CSSGroupingRule) {
        rewrite(rule.cssRules, rule)
      }
    }
  }
  for (const sheet of Array.from(document.styleSheets)) rewrite(sheet.cssRules, sheet)
}

test('shows navigation in browsers without :has() after redirecting a non-admin', async ({
  page: admin,
  browser,
  baseURL,
}) => {
  await signIn(admin, 'no-has')
  await join(admin, 'no-has')
  await admin.goto('/admin')
  await expect(admin.getByText('Betting:', { exact: false })).toBeVisible()
  const invitation = await admin.request.post('/api/admin-create-invitation', {
    data: { email: 'ui-no-has-member@e2e.test', send: false },
  })
  expect(invitation.ok(), await invitation.text()).toBe(true)

  const page = await browser.newPage({ baseURL })
  try {
    await signIn(page, 'no-has-member')
    await join(page, 'no-has-member')
    const response = await page.request.get('/admin', { maxRedirects: 0 })
    expect(response.status()).toBe(307)
    expect(new URL(response.headers().location, baseURL).pathname).toBe('/')

    await page.setViewportSize({ width: 1364, height: 844 })
    await page.goto('/admin')
    await expect(page).toHaveURL('/')
    const sidebar = page.getByRole('navigation', { name: 'Sidebar' })
    await expect(sidebar).toBeVisible()
    await page.evaluate(withoutHas, false)
    await expect(sidebar).toBeHidden()
    await page.evaluate(withoutHas, true)
    await expect(sidebar).toBeVisible()
    const sidebarBox = (await sidebar.boundingBox())!
    const mainBox = (await page.getByRole('main').boundingBox())!
    expect(sidebarBox.x + sidebarBox.width).toBeCloseTo(mainBox.x, 1)

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/admin')
    await expect(page).toHaveURL('/')
    const bar = page.getByRole('navigation', { name: 'Bottom navigation' })
    await expect(bar).toBeVisible()
    await page.evaluate(withoutHas, false)
    await expect(bar).toBeHidden()
    await page.evaluate(withoutHas, true)
    await expect(bar).toBeVisible()
    await expect(sidebar).toBeHidden()
  } finally {
    await page.close()
  }
})

test('restores the owner tab by name when Questions disappears', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, 'profile')
  const { id, username } = await join(page, 'profile')
  const market = await createMarket(page, 'Will this profile market be unlisted?')
  const profile = '/' + username
  const storageKey = 'profile-tabs-' + id
  const account = page.getByRole('tab', { name: 'Settings', exact: true })
  const summary = page.getByRole('tab', { name: 'Summary', exact: true })
  const questions = page.getByRole('tab', { name: 'Markets', exact: true })
  const sidebarProfile = page
    .getByRole('navigation', { name: 'Sidebar' })
    .locator('a[href="' + profile + '"]')

  await page.goto(profile)
  await expect(questions).toBeVisible()
  await page.evaluate((key) => localStorage.setItem(key, '999'), storageKey)
  await page.goto(profile + '?tab=account')
  await expect(account).toHaveAttribute('aria-selected', 'true')
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey))
    .toBe('"account"')

  await page.goto('/')
  const unlisted = await page.request.post('/api/v0/market/' + market.id + '/update', {
    data: { visibility: 'unlisted' },
  })
  expect(unlisted.ok(), await unlisted.text()).toBe(true)
  await sidebarProfile.click()
  await expect(questions).toHaveCount(0)
  await expect(account).toHaveAttribute('tabindex', '0')
  await expect(
    page.getByRole('tabpanel', { name: 'Settings' }).getByRole('button', { name: 'Sign out' })
  ).toBeVisible()

  await page.goto('/')
  await page.evaluate((key) => localStorage.setItem(key, '999'), storageKey)
  await page.goto(profile)
  await expect(summary).toHaveAttribute('tabindex', '0')
  await summary.press('End')
  await expect(account).toBeFocused()
  await expect(account).toHaveAttribute('aria-selected', 'true')

  const viewer = await browser.newPage({ baseURL })
  try {
    await signIn(viewer, 'profile-viewer')
    await join(viewer, 'profile-viewer')
    await viewer.goto(profile + '?tab=account')
    await expect(viewer.getByRole('tab', { name: 'Achievements' })).toBeVisible()
    await expect(viewer.getByRole('tab', { name: 'Settings', exact: true })).toHaveCount(0)
  } finally {
    await viewer.close()
  }
})

test('Browse finds new markets while open and when returning to the page', async ({
  browser,
  page,
}) => {
  await signIn(page, 'browse-reader')
  await join(page, 'browse-reader')
  const writer = await browser.newPage()
  try {
    await signIn(writer, 'browse-creator')
    await join(writer, 'browse-creator')
    const first = 'Will Browse show this existing market?'
    const second = 'Will Browse update while the list is open?'
    const third = 'Will Browse refresh when I come back?'
    await createMarket(writer, first)

    let subscribed = false
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/ws') return
      const subscriptions = new Set<number>()
      socket.on('framesent', ({ payload }) => {
        const frame = payload.toString()
        if (!frame.startsWith('{')) return
        const message = JSON.parse(frame)
        if (message.type === 'subscribe' && message.topics.includes('global/new-contract')) {
          subscriptions.add(message.txid)
        }
      })
      socket.on('framereceived', ({ payload }) => {
        const frame = payload.toString()
        if (!frame.startsWith('{')) return
        const message = JSON.parse(frame)
        if (message.type === 'ack' && message.success && subscriptions.has(message.txid))
          subscribed = true
      })
    })

    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(page.getByText(first, { exact: true })).toBeVisible()
    await expect.poll(() => subscribed).toBe(true)
    const liveRefresh = page.waitForRequest((request) => searchEndpoint(new URL(request.url())))
    await createMarket(writer, second)
    await liveRefresh
    await expect(page.locator('[data-market-id]').first()).toContainText(second)

    await page.getByText(first, { exact: true }).click()
    await expect(page).toHaveURL(/will-browse-show-this-existing/)
    await createMarket(writer, third)
    const returnRefresh = page.waitForRequest((request) => {
      const url = new URL(request.url())
      return searchEndpoint(url) || url.pathname.endsWith('/index.json')
    })
    await page
      .getByRole('navigation', { name: 'Sidebar' })
      .getByRole('link', { name: 'Markets', exact: true })
      .click()
    await returnRefresh
    await expect(page.locator('[data-market-id]').first()).toContainText(third)

    await page.goto('/?s=score&f=resolved&extra=kept#results')
    const filters = page.getByRole('dialog', { name: 'More filters' })
    await page.getByRole('button', { name: /More filters/ }).click()
    await expect(filters.getByRole('combobox', { name: /Sort/ })).toHaveValue('score')
    await expect(filters.getByRole('combobox', { name: 'Status' })).toHaveValue('resolved')
    await filters.getByRole('button', { name: 'Clear filters' }).click()
    await expect(filters).toBeHidden()
    await expect(page).toHaveURL(/\/\?extra=kept#results$/)
    await expect(page.getByRole('button', { name: 'Open', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(page.locator('[data-market-id]').first()).toContainText(third)

    const marketResponse = await page.request.get('/api/search-markets-full', {
      params: { sort: 'newest', limit: 1 },
    })
    expect(marketResponse.ok()).toBe(true)
    const [fixture] = await marketResponse.json()
    let rows = Array.from({ length: 45 }, (_, i) => ({
      ...fixture,
      id: 'scroll-' + i,
      question: 'Browse scroll fixture ' + i,
      createdTime: fixture.createdTime - i,
    }))
    await page.route(searchEndpoint, async (route) => {
      const params = new URL(route.request().url()).searchParams
      const start = rows.findIndex((row) => row.id === params.get('beforeId')) + 1
      await route.fulfill({
        json: rows.slice(start, start + Number(params.get('limit'))),
      })
    })
    await page.reload()
    const reading = page.locator('[data-market-id="scroll-20"]')
    await reading.scrollIntoViewIfNeeded()
    const readTop = () => reading.evaluate((row) => row.getBoundingClientRect().top)
    const top = await readTop()
    rows = [{ ...fixture, id: 'scroll-new' }, ...rows]
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    await expect(page.locator('[data-market-id="scroll-new"]')).toHaveCount(1)
    await expect.poll(async () => Math.abs((await readTop()) - top)).toBeLessThan(2)

    // At the end of the list, markets created meanwhile go on top: none
    // drops off the bottom, and the end stays the end.
    const end = page.getByText('You’re all caught up', { exact: false })
    await page.locator('[data-market-id="scroll-39"]').scrollIntoViewIfNeeded()
    await expect(page.locator('[data-market-id="scroll-44"]')).toHaveCount(1)
    await page.locator('[data-market-id="scroll-44"]').scrollIntoViewIfNeeded()
    await expect(end).toBeVisible()
    rows = [{ ...fixture, id: 'scroll-newer-1' }, { ...fixture, id: 'scroll-newer-2' }, ...rows]
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    await expect(page.locator('[data-market-id="scroll-newer-1"]')).toHaveCount(1)
    await expect(page.locator('[data-market-id="scroll-44"]')).toHaveCount(1)
    await expect(page.locator('[data-market-id]')).toHaveCount(48)
    await expect(end).toBeVisible()
  } finally {
    await writer.close()
  }
})

test('Browse resumes visible pagination after a live refresh', async ({ page }) => {
  await signIn(page, 'browse-pagination')
  await join(page, 'browse-pagination')
  const question = 'Will the last open market load without scrolling?'
  const { id } = await createMarket(page, question)
  const result = await page.request.get('/api/search-markets-full', {
    params: { sort: 'newest', term: question },
  })
  expect(result.ok()).toBe(true)
  const [fixture] = (await result.json()).filter((market: { id: string }) => market.id === id)
  const older = {
    ...fixture,
    id: 'older-open-market',
    createdTime: fixture.createdTime - 1,
  }
  const oldest = {
    ...fixture,
    id: 'oldest-open-market',
    createdTime: fixture.createdTime - 2,
  }
  let rows = [fixture]
  let unavailable = false
  await page.route(searchEndpoint, (route) => {
    if (unavailable) return route.fulfill({ status: 503, json: { message: 'Test outage' } })
    const params = new URL(route.request().url()).searchParams
    const cutoff = params.get('beforeTime')
    const matches = cutoff ? rows.filter((row) => row.createdTime < Number(cutoff)) : rows
    return route.fulfill({
      json: matches.slice(0, Number(params.get('limit'))),
    })
  })

  const refresh = () =>
    page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
  const end = page.getByText('You’re all caught up', { exact: false })
  const empty = page.getByText('No matching markets')
  await page.goto('/?f=open')
  await expect(page.locator(`[data-market-id="${id}"]`)).toBeVisible()
  await expect(end).toBeVisible()

  // A failed refresh must keep the last page available. A successful retry
  // may extend the exhausted window even when its first row is unchanged.
  unavailable = true
  const alert = page.getByRole('alert').filter({ hasText: 'Couldn’t refresh' })
  // The rows render on the server, before the page listens for pageshow.
  await expect(async () => {
    await refresh()
    await expect(alert).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
  await expect(page.locator(`[data-market-id="${id}"]`)).toBeVisible()
  await expect(empty).toHaveCount(0)
  unavailable = false
  rows = [fixture, older]
  await alert.getByRole('button', { name: 'Try again' }).click()
  await expect(alert).toBeHidden()
  await expect(page.locator('[data-market-id="older-open-market"]')).toBeVisible()
  await expect(end).toBeVisible()

  // The previous window empties, but an older market still matches the filter.
  rows = [oldest]
  await refresh()
  await expect(page.locator('[data-market-id="oldest-open-market"]')).toBeVisible()
  await expect(page.locator('[data-market-id]')).toHaveCount(1)
  await expect(empty).toHaveCount(0)

  rows = []
  await refresh()
  await expect(empty).toBeVisible()
})

test('ranked Followed Browse refreshes after a same-count Topic swap', async ({ page }) => {
  await signIn(page, 'browse-followed')
  await join(page, 'browse-followed')

  const createTopic = async (name: string) => {
    const created = await page.request.post('/api/creategroup', {
      data: { name, memberIds: [], privacyStatus: 'public' },
    })
    expect(created.ok(), await created.text()).toBe(true)
    return (await created.json()).group.id as string
  }
  const setFollowed = async (groupId: string, follow: boolean) => {
    const followed = await page.request.post('/api/follow-topic', { data: { groupId, follow } })
    expect(followed.ok(), await followed.text()).toBe(true)
  }
  const firstTopic = await createTopic('Followed swap lakes')
  const secondTopic = await createTopic('Followed swap trails')
  const firstMarket = await createMarket(page, 'Will the lake trail open?', [firstTopic])
  const secondMarket = await createMarket(page, 'Will the ridge trail open?', [secondTopic])

  // Creating a Topic joins its creator as an admin. Use the same member role
  // before and after the swap so only the Topic ID changes.
  await setFollowed(firstTopic, false)
  await setFollowed(secondTopic, false)
  await setFollowed(firstTopic, true)

  const topicRoles = async () => {
    const response = await page.request.get('/api/get-my-group-roles')
    expect(response.ok(), await response.text()).toBe(true)
    const roles: { groupId: string; role: string }[] = await response.json()
    return roles.filter(({ groupId }) => groupId === firstTopic || groupId === secondTopic)
  }
  expect(await topicRoles()).toEqual([{ groupId: firstTopic, role: 'member' }])

  const setVisible = (visible: boolean) =>
    page.evaluate((visible) => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: !visible,
      })
      document.dispatchEvent(new Event('visibilitychange'))
    }, visible)
  const followedSearch = () =>
    page.waitForResponse((res) => {
      const url = new URL(res.url())
      return followedEndpoint(url) && url.searchParams.get('sort') === 'score'
    })
  const firstRow = page.locator(`[data-market-id="${firstMarket.id}"]`)
  const secondRow = page.locator(`[data-market-id="${secondMarket.id}"]`)
  const [initialSearch] = await Promise.all([followedSearch(), page.goto('/?s=score&tf=followed')])
  expect(initialSearch.ok()).toBe(true)
  // The first rendered result has committed together with its membership basis.
  await expect(firstRow).toBeVisible()
  await expect(secondRow).toHaveCount(0)

  await setVisible(false)
  await setFollowed(firstTopic, false)
  await setFollowed(secondTopic, true)
  expect(await topicRoles()).toEqual([{ groupId: secondTopic, role: 'member' }])

  const [refreshedSearch] = await Promise.all([followedSearch(), setVisible(true)])
  expect(refreshedSearch.ok()).toBe(true)
  await expect(secondRow).toBeVisible()
  await expect(firstRow).toHaveCount(0)
})

test('preserves Browse topic focus across delayed search results', async ({ page }) => {
  await signIn(page, 'browse')
  const { id: userId } = await join(page, 'browse')
  const question = 'Will the isolated Browse fixtures render?'
  const { id } = await createMarket(page, question)
  const response = await page.request.get('/api/search-markets-full', {
    params: { term: question },
  })
  expect(response.ok()).toBe(true)
  const markets = await response.json()
  const market = markets.find((candidate: { id: string }) => candidate.id === id)
  expect(market).toBeTruthy()

  const ten = latch()
  const fullResults = latch()
  const partialResults = latch()
  const focusElsewhere = latch()
  let topicResults = { count: 10, ready: fullResults.ready }
  const fixtures = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...market,
      id: market.id + '-' + i,
      question: 'Browse fixture ' + (i + 1),
    }))
  await page.route(searchEndpoint, async (route) => {
    const { searchParams } = new URL(route.request().url())
    const term = searchParams.get('term')
    let count = term === 'ten markets' ? 10 : term === 'nine markets' ? 9 : 0
    if (searchParams.get('topicSlug') === 'local-art') {
      count = 1
    } else if (term === 'ten markets') {
      await ten.ready
    }
    await route.fulfill({ json: fixtures(count) })
  })
  await page.route(followedEndpoint, async (route) => {
    const { count, ready } = topicResults
    await ready
    await route.fulfill({ json: { contracts: fixtures(count), followedBasis: '[]' } })
  })
  await page.route('**/api/v0/group/local-art?*', (route) =>
    route.fulfill({
      json: { slug: 'local-art', name: 'Local arts and crafts' },
    })
  )

  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/?q=zero')
    const search = page.getByRole('searchbox', { name: 'Search markets' })
    const filters = page.getByRole('button', { name: /More filters/ })
    const dialog = page.getByRole('dialog', { name: 'More filters' })
    const topic = dialog.getByRole('combobox', { name: 'Topic' })
    const tenth = page.getByText('Browse fixture 10', { exact: true })
    const clear = page.getByRole('button', { name: /Remove topic/ })
    const applyTopic = async () => {
      await filters.press('Enter')
      await topic.selectOption('followed')
      const requestWithTopic = page.waitForRequest((request) =>
        followedEndpoint(new URL(request.url()))
      )
      await dialog.getByRole('button', { name: 'Apply filters' }).press('Enter')
      await requestWithTopic
      await expect(dialog).toBeHidden()
      await expect(filters).toBeFocused()
    }
    await expect(page.getByText('No matching markets')).toBeVisible()
    await expect(filters).toBeVisible()
    await search.fill('nine markets')
    await expect(page.getByText('Browse fixture 9', { exact: true })).toBeVisible()
    await expect(filters).toBeVisible()
    const tenRequested = page.waitForRequest((request) => {
      const url = new URL(request.url())
      return searchEndpoint(url) && url.searchParams.get('term') === 'ten markets'
    })
    await search.fill('ten markets')
    await tenRequested
    await expect(search).toBeFocused()
    ten.release()
    await expect(tenth).toBeVisible()

    // Delayed responses must not pull focus away from the trigger, even
    // when the result set shrinks or the reader returns to the search box.
    await applyTopic()
    await expect(tenth).toHaveCount(0)
    fullResults.release()
    await expect(tenth).toBeVisible()
    await expect(filters).toBeFocused()
    await filters.press('Enter')
    await expect(topic).toHaveValue('followed')
    await page.keyboard.press('Escape')
    await expect(filters).toBeFocused()
    await clear.press('Enter')
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('ten markets')
    await expect(tenth).toBeVisible()

    topicResults = { count: 9, ready: partialResults.ready }
    await applyTopic()
    partialResults.release()
    await expect(page.locator('[data-market-id]')).toHaveCount(9)
    await expect(filters).toBeFocused()
    await expect(clear).toBeVisible()
    await clear.press('Enter')
    await expect(search).toBeFocused()
    await expect(tenth).toBeVisible()

    topicResults = { count: 1, ready: focusElsewhere.ready }
    await applyTopic()
    await search.focus()
    focusElsewhere.release()
    await expect(page.locator('[data-market-id]')).toHaveCount(1)
    await expect(search).toBeFocused()

    await page.goto('/?q=local&tf=local-art')
    await expect(clear).toContainText('Local arts and crafts')
    await clear.press('Enter')
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('local')
    await expect.poll(() => new URL(page.url()).searchParams.get('tf') ?? '').toBe('')

    await page.goto('/?q=100%25%20%2B%20caf%C3%A9')
    await expect(search).toHaveValue('100% + café')
    await page.evaluate((key) => {
      localStorage.setItem(key, JSON.stringify({ q: 'saved query', f: 'open' }))
    }, `browse-${userId}-local-state`)
    await page.goto('/?extra=kept')
    await expect(search).toHaveValue('')
    await search.fill('100% + café')
    await expect(page).toHaveURL((url) => url.searchParams.get('q') === '100% + café')
    await search.fill('')
    await expect(page).toHaveURL(
      (url) =>
        !url.searchParams.has('q') &&
        url.searchParams.get('f') === 'open' &&
        url.searchParams.get('extra') === 'kept'
    )
  } finally {
    ten.release()
    fullResults.release()
    partialResults.release()
    focusElsewhere.release()
  }
})

test('keeps Home balance live and reconciles the narrow net-worth display', async ({ page }) => {
  await signIn(page, 'home')
  const { id: userId, username } = await join(page, 'home')
  const { id: marketId } = await createMarket(page, 'Will the Home balance change after a trade?')
  await page.route(snapshotEndpoint, (route) =>
    route.fulfill({
      json: {
        balance: 965,
        manaInvestmentValue: -0.5,
        manaProfit: 3,
        manaMetrics: [],
        contracts: [],
      },
    })
  )
  await page.route('**/api/v0/get-season-info?*', (route) => route.fulfill({ json: { season: 1 } }))
  await page.route('**/api/league-standings?*', (route) =>
    route.fulfill({
      json: [{ userId, season: 1, division: 1, cohort: 'test', rank: 1 }],
    })
  )
  await page.route('**/api/get-predictle-markets?*', (route) =>
    route.fulfill({ json: { puzzleNumber: 1, markets: [] } })
  )
  await page.route('**/api/get-predictle-result?*', (route) =>
    route.fulfill({ json: { hasResult: false } })
  )

  await page.setViewportSize({ width: 320, height: 844 })
  await page.goto('/')
  const chip = page.locator('a[href="/me?tab=summary"]:visible')
  await expect(chip).toBeVisible()
  await chip.click()
  await expect(page).toHaveURL('/' + username + '?tab=summary')
  const summary = page.getByRole('tabpanel', { name: 'Summary' })
  const balance = summary.locator('dl').filter({
    has: page.getByText('Balance', { exact: true }),
  })
  const netWorth = summary.getByRole('button', { name: /Net worth/i })
  await expect(summary.getByText('Bronze', { exact: true })).toBeVisible()
  await expect(summary.getByText('Predictle', { exact: true })).toHaveCount(0)
  // Whole mana: 965 and −0.5 (rounded to −1) reconcile to 964.
  await expect(netWorth).toContainText('964')
  await expect(netWorth).toContainText('+3')
  await expect
    .poll(async () => {
      const balanceBox = await balance.boundingBox()
      const worthBox = await netWorth.boundingBox()
      return (
        !!balanceBox &&
        !!worthBox &&
        Math.abs(balanceBox.y - worthBox.y) < 1 &&
        balanceBox.x + balanceBox.width <= worthBox.x &&
        worthBox.x + worthBox.width <= 320
      )
    })
    .toBe(true)
  await netWorth.click()
  const details = page.getByRole('dialog')
  await expect(details.getByText('Balance at last refresh')).toBeVisible()
  await expect(details.getByText('Position value after loans')).toBeVisible()
  await expect(details.locator('dd')).toHaveText([/965$/, /^\u2212.*1$/])
  await expect(details.getByText(/964$/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(details).toBeHidden()

  await page.setViewportSize({ width: 1364, height: 844 })
  const sidebarProfile = page
    .getByRole('navigation', { name: 'Sidebar' })
    .locator('a[href="/' + username + '"]')
  const formattedBalance = async () => {
    const response = await page.request.get('/api/v0/me')
    expect(response.ok()).toBe(true)
    const { balance } = await response.json()
    return Math.floor(balance + 1e-11).toLocaleString('en-US')
  }
  const before = await formattedBalance()
  await expect(balance.locator('dd')).toHaveText(before)
  await expect(sidebarProfile).toContainText(before)
  const bet = await page.request.post('/api/v0/bet', {
    data: { contractId: marketId, outcome: 'YES', amount: 10 },
  })
  expect(bet.ok(), await bet.text()).toBe(true)
  await expect.poll(formattedBalance).not.toBe(before)
  const after = await formattedBalance()
  await expect(balance.locator('dd')).toHaveText(after)
  await expect(sidebarProfile).toContainText(after)
  await page.setViewportSize({ width: 320, height: 844 })
  await page
    .getByRole('navigation', { name: 'Bottom navigation' })
    .getByRole('link', { name: 'Markets', exact: true })
    .click()
  await expect(chip).toContainText(after)
})

test('aligns Inbox and Invitations page headers', async ({ page }) => {
  await signIn(page, 'headers')
  await join(page, 'headers')
  for (const [width, padding] of [
    [1364, '24px'],
    [390, '16px'],
  ] as const) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/inbox')
    const notifications = page.getByRole('heading', {
      name: 'Inbox',
      exact: true,
    })
    await expect(notifications.locator('..')).toHaveCSS('padding-top', padding)
    const menu = await openMoreMenu(page)
    await menu.getByRole('link', { name: 'Invitations' }).click()
    await expect(menu).toHaveCount(0)
    const invitations = page.getByRole('heading', {
      name: 'Invitations',
      exact: true,
    })
    await expect(invitations.locator('..')).toHaveCSS('padding-top', padding)
  }
})

test('handles an in-flight notification rejection during sign-out', async ({ page }) => {
  await signIn(page, 'sign-out')
  await join(page, 'sign-out')
  const notifications = (url: URL) => url.pathname === '/api/get-unseen-notifications'
  const signOut = (url: URL) => url.pathname === '/api/auth/sign-out'
  const sendNotificationResponse = latch()
  const finishSignOut = latch()
  const sessionEnded = latch()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      /Failed to load (unseen )?notifications/.test(message.text())
    ) {
      errors.push(message.text())
    }
  })
  await page.route(notifications, async (route) => {
    await sendNotificationResponse.ready
    await route.fulfill({
      status: 401,
      json: { message: 'Sign in to continue' },
    })
  })
  await page.route(signOut, async (route) => {
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    sessionEnded.release()
    await finishSignOut.ready
    await route.fulfill({ response })
  })
  try {
    const loading = page.waitForRequest((request) => notifications(new URL(request.url())))
    await page.goto('/settings')
    await loading
    await page.getByRole('button', { name: 'Sign out' }).click()
    await sessionEnded.ready
    const rejected = page.waitForResponse((response) => notifications(new URL(response.url())))
    sendNotificationResponse.release()
    const response = await rejected
    expect(response.status()).toBe(401)
    await response.finished()
    // Let the browser's fetch rejection handlers run before navigation.
    await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
    expect(errors).toEqual([])
    finishSignOut.release()
    await expect(page).toHaveURL(/\/sign-in$/)
    expect(errors).toEqual([])
  } finally {
    sendNotificationResponse.release()
    finishSignOut.release()
  }
})

test("serves the app's 404 page for a missing market, profile or route", async ({ page }) => {
  await signIn(page, 'not-found')
  await join(page, 'not-found')
  for (const [path, hint] of [
    ['/nobody_here/no-such-market', 'This market may have been deleted'],
    ['/nobody_here', 'Nothing lives at this address'],
    ['/a/b/c', 'Nothing lives at this address'],
  ] as const) {
    const response = await page.goto(path)
    expect(response?.status()).toBe(404)
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
    await expect(page.getByText(hint)).toBeVisible()
    await expect(page).toHaveTitle(/^Page not found · /)
    expect(await page.locator('html').getAttribute('lang')).toBe('en')
  }
})

test("gathers a market's tools in the Manage bar and says who a closed market waits for", async ({
  browser,
  baseURL,
  page,
}) => {
  await signIn(page, 'manage')
  const { username } = await join(page, 'manage')
  const question = 'Will the Manage bar hold every tool?'
  const created = await page.request.post('/api/v0/market', {
    data: { question, outcomeType: 'BINARY', initialProb: 50, liquidityTier: 100 },
  })
  expect(created.ok(), await created.text()).toBe(true)
  const { id, slug } = (await created.json()) as { id: string; slug: string }
  const marketPath = `/${username}/${slug}`

  await page.goto(marketPath)
  const manage = page.getByRole('navigation', { name: 'Manage this market' })
  await expect(manage).toBeVisible()
  for (const name of ['Rules', 'Image', 'Topics', 'Add liquidity', 'Resolve early'])
    await expect(manage.getByRole('button', { name, exact: true })).toBeVisible()
  await expect(manage.getByRole('link', { name: 'Duplicate' })).toBeVisible()
  // The scattered pencils and camera are gone.
  for (const name of ['Edit question', 'Edit close time', 'Edit topics', 'Add banner'])
    await expect(page.getByRole('button', { name })).toHaveCount(0)

  await manage.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('menuitem', { name: 'Question' }).click()
  await expect(page.getByRole('textbox').first()).toHaveValue(question)
  await page.getByRole('button', { name: 'Cancel editing question' }).click()
  await expect(page.getByRole('heading', { level: 1, name: question })).toBeVisible()

  // A creator with no rules is asked for them.
  await expect(page.getByText(/^No rules yet\. Say what counts/)).toBeVisible()
  await page.getByRole('button', { name: 'Add rules' }).click()
  await expect(page.getByRole('button', { name: 'Add rules' })).toHaveCount(0)

  const closed = await page.request.post(`/api/v0/market/${id}/close`, { data: {} })
  expect(closed.ok(), await closed.text()).toBe(true)
  await page.goto(marketPath)
  const banner = page.getByRole('status').filter({ hasText: /^Closed / })
  await expect(banner).toContainText('No one bet on it.')
  await expect(manage.getByRole('button', { name: 'Resolve early' })).toHaveCount(0)
  await banner.getByRole('button', { name: 'Resolve', exact: true }).click()
  await expect(banner.getByRole('button', { name: 'Resolve', exact: true })).toHaveCount(0)

  const viewer = await browser.newPage({ baseURL })
  try {
    await signIn(viewer, 'manage-viewer')
    await join(viewer, 'manage-viewer')
    await viewer.goto(marketPath)
    const waiting = viewer.getByRole('status').filter({ hasText: /^Closed / })
    await expect(waiting).toContainText(`Waiting for ${username} to resolve it.`)
    // The viewers here are Admins, who may resolve it for the creator.
    await expect(waiting.getByRole('button', { name: 'Admin resolve' })).toBeVisible()
    await expect(viewer.getByText('No rules yet · Ask the creator to clarify')).toBeVisible()
  } finally {
    await viewer.close()
  }
})
