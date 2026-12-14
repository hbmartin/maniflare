import { expect, test, type Locator, type Page } from '@playwright/test'

import { codesSentTo, nextCode } from './codes'

const searchEndpoint = (url: URL) => url.pathname === '/api/search-markets-full'
const groupRolesEndpoint = (url: URL) => url.pathname === '/api/get-my-group-roles'
const snapshotEndpoint = (url: URL) =>
  url.pathname === '/api/get-daily-changed-metrics-and-contracts'

const visitorAddresses = {
  account: '10.0.2.1',
  profile: '10.0.2.2',
  browse: '10.0.2.3',
  home: '10.0.2.4',
  headers: '10.0.2.5',
  'sign-out': '10.0.2.6',
  'profile-viewer': '10.0.2.7',
  'topic-urls': '10.0.2.8',
  'query-navigation': '10.0.2.9',
  'username-only': '10.0.2.10',
  'browse-reader': '10.0.2.11',
  'browse-creator': '10.0.2.12',
  'browse-pagination': '10.0.2.13',
  'browse-followed': '10.0.2.14',
  nav: '10.0.2.15',
}

async function signIn(page: Page, fixture: keyof typeof visitorAddresses) {
  const email = 'ui-' + fixture + '@e2e.test'
  // Give separate visitors independent sign-in rate limits.
  const headers = { 'cf-connecting-ip': visitorAddresses[fixture] }
  const seen = codesSentTo(email)
  const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
    headers,
    data: { email, type: 'sign-in' },
  })
  expect(sent.status()).toBe(200)
  const signedIn = await page.request.post('/api/auth/sign-in/email-otp', {
    headers,
    data: { email, otp: await nextCode(email, seen) },
  })
  expect(signedIn.status()).toBe(200)
}

async function join(page: Page, fixture: string) {
  const username = 'ui_' + fixture.replaceAll('-', '_')
  const response = await page.request.post('/api/createuser', {
    data: { username },
  })
  expect(response.ok(), await response.text()).toBe(true)
  const { user } = await response.json()
  return { id: user.id as string, username }
}

async function createMarket(page: Page, question: string) {
  const response = await page.request.post('/api/v0/market', {
    data: {
      question,
      outcomeType: 'BINARY',
      initialProb: 50,
      liquidityTier: 100,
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
  await expect(page).toHaveURL('/home')

  await page.goto(`/${username}?tab=edit%20profile`)
  await expect(editUsername).toHaveValue(username)
  await expect(displayNameField).toHaveCount(0)

  await page.goto('/admin/update-user')
  await page.getByPlaceholder('Search by username...').fill(username)
  await page.getByRole('button', { name: /@ui_username_only$/ }).click()
  await expect(editUsername).toHaveValue(username)
  await expect(displayNameField).toHaveCount(0)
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
    await expect(page.getByText('Site activity feed')).toBeVisible()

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
      .getByRole('tabpanel', { name: 'Trades' })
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
  await page.goto('/notifications?tab=general&p=1&extra=kept')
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
  await page.getByRole('tab', { name: 'Settings' }).click()
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('tab') === 'settings' &&
      url.searchParams.get('p') === '0' &&
      url.searchParams.get('extra') === 'kept'
  )
  await page.goto('/notifications?p=99')
  await expect(lastItem).toBeVisible()
  await expect(page).toHaveURL(/\?p=99$/)
  await page.goto('/notifications?p=1bad')
  await expect(firstItem).toBeVisible()
})

test('opens Account from a missing profile on desktop and mobile', async ({ page, request }) => {
  const signedOut = await request.get('/me/account', { maxRedirects: 0 })
  expect(signedOut.headers().location).toMatch(/\/sign-in\?next=%2Fme%2Faccount$/)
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
    await expect(page.getByRole('heading', { name: '404: Oops!' })).toBeVisible()
    const sidebar = page.getByRole('navigation', { name: 'Sidebar' })
    if (width === 390) {
      await expect(page.getByRole('button', { name: 'More menu' })).toHaveCount(0)
      await page
        .getByRole('navigation', { name: 'Bottom navigation' })
        .getByRole('radio', { name: 'Home' })
        .click()
      await page.getByRole('button', { name: 'More menu' }).click()
      const drawer = page.getByRole('dialog', { name: 'More menu' })
      for (const [name, href] of [
        ['Leagues', '/leagues'],
        ['Explore', '/explore'],
      ]) {
        await expect(drawer.getByRole('link', { name })).toHaveAttribute('href', href)
      }
    } else {
      await expect(sidebar.getByRole('button', { name: 'More', exact: true })).toHaveCount(0)
    }
    await sidebar.getByRole('link', { name: 'Account', exact: true }).click()
    await expect(page).toHaveURL(/\/me\/account$/)
    await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible()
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
        slots: Array.from(nav.querySelectorAll<HTMLElement>('[data-nav-slot]'), (slot) => [
          slot.offsetLeft,
          slot.offsetTop,
          slot.offsetWidth,
          slot.offsetHeight,
        ]),
      })
    const initial = measure()
    const key = nav.querySelector('[data-slot="segmented-control-indicator"]')
    let widestKey = 0
    let frames = 0
    let changed = false
    let frame = requestAnimationFrame(check)

    function check() {
      frames++
      changed ||= !nav.isConnected || measure() !== initial
      widestKey = Math.max(widestKey, key?.getBoundingClientRect().width ?? 0)
      frame = requestAnimationFrame(check)
    }

    return {
      stop: () => {
        cancelAnimationFrame(frame)
        return { frames, widestKey, changed: changed || !nav.isConnected || measure() !== initial }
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
  await page.goto('/home')

  await expect(page.getByRole('navigation', { name: 'Bottom navigation' })).toBeHidden()
  const sidebar = page.getByRole('navigation', { name: 'Sidebar' })
  const home = sidebar.getByRole('link', { name: 'Home', exact: true })
  const notifications = sidebar.getByRole('link', { name: 'Notifications' })
  const create = sidebar.getByRole('link', { name: 'Create a Bet', exact: true })
  const homeIcon = home.locator('[data-nav-icon="home"]')
  const activeAnimations = (control: Locator) =>
    control.evaluate((element) => element.getAnimations({ subtree: true }).length)
  const sidebarNode = await sidebar.elementHandle()
  const sidebarBox = (await sidebar.boundingBox())!
  const mainBox = (await page.getByRole('main').boundingBox())!

  expect(sidebarBox.x + sidebarBox.width).toBeCloseTo(mainBox.x, 1)
  await expect(home).toHaveAttribute('aria-current', 'page')
  await expect(notifications.locator('[data-nav-icon="bell"]')).toBeVisible()
  await expect(page.getByRole('button', { name: 'More menu' })).toHaveCount(0)
  await home.hover()
  await home.focus()
  expect(await activeAnimations(homeIcon)).toBe(0)

  const bellAnimation = await watchNavigationAnimation(notifications)
  await notifications.press('Enter')
  await expect(page).toHaveURL(/\/notifications$/)
  expect(await sidebar.evaluate((node, handle) => node === handle, sidebarNode)).toBe(true)
  await expect.poll(() => bellAnimation.evaluate((motion) => motion.endedOn)).toBe('/notifications')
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
    await mobile.goto('/home')
    const bar = mobile.getByRole('navigation', { name: 'Bottom navigation' })
    const newBet = bar.getByRole('radio', { name: 'New Bet', exact: true })
    const more = mobile.getByRole('button', { name: 'More menu' })
    const menuIcon = mobile.locator('[data-nav-icon="hamburger-menu"]')
    const drawer = mobile.getByRole('dialog', { name: 'More menu' })
    const mobileHome = bar.getByRole('radio', { name: 'Home', exact: true })
    const profile = bar.getByRole('radio', { name: 'Profile', exact: true })
    const inbox = bar.getByRole('radio', { name: /Inbox/ })
    await expect(more).toBeVisible()
    const isPageScrollable = () =>
      mobile.evaluate(
        () => document.documentElement.scrollHeight > document.documentElement.clientHeight
      )
    const layout = mobile.locator('[data-page-bottom-navigation]')
    await expect(mobile.locator('html')).toHaveCSS('scrollbar-gutter', 'stable')
    const { width } = (await layout.boundingBox())!
    const box = (await more.boundingBox())!
    expect(box.x + box.width).toBeGreaterThan(width - 20)
    expect(box.y).toBeLessThan(100)
    const dock = (await bar.boundingBox())!
    expect(dock).toMatchObject({ x: 12, width: width - 24, height: 56 })
    expect(dock.y + dock.height).toBe(844 - 12)
    const key = bar.locator('[data-slot="segmented-control-indicator"]')
    await expect(key).toBeVisible()
    await expect(key).toHaveAttribute('data-ready', 'true')
    await expect(mobileHome).toBeChecked()
    expect((await mobileHome.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await expect(bar.getByRole('button', { name: 'More menu' })).toHaveCount(0)
    await expect(newBet.locator('[data-nav-icon="plus-circled"]')).toBeVisible()

    await more.tap()
    await expect(drawer).toBeVisible()
    await expect.poll(() => activeAnimations(menuIcon)).toBeGreaterThan(0)
    await mobile.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect(more).toBeFocused()

    const frames = await watchBottomBar(bar)
    const newBetAnimation = await watchNavigationAnimation(newBet)
    await newBet.tap()
    await expect(mobile).toHaveURL(/\/create$/)
    await expect(newBet).toBeChecked()
    await expect
      .poll(async () => Math.abs((await key.boundingBox())!.x - (await newBet.boundingBox())!.x))
      .toBeLessThan(1)
    await expect(mobile.getByPlaceholder("What's your question?")).toBeFocused()
    await expect(more).toHaveCount(0)
    await expect.poll(() => newBetAnimation.evaluate((motion) => motion.endedOn)).toBe('/create')

    const profileAnimation = await watchNavigationAnimation(profile)
    await profile.tap()
    await expect(mobile).toHaveURL(new RegExp('/' + username + '$'))
    await expect
      .poll(() => profileAnimation.evaluate((motion) => motion.endedOn))
      .toBe('/' + username)

    await inbox.tap()
    await expect(mobile).toHaveURL(/\/notifications$/)
    await mobileHome.tap()
    await expect(mobile).toHaveURL(/\/home$/)
    const samples = await frames.evaluate((watch) => watch.stop())
    expect(samples.frames).toBeGreaterThan(4)
    expect(samples.changed).toBe(false)
    expect(samples.widestKey).toBeGreaterThan((await mobileHome.boundingBox())!.width + 1)

    await mobileHome.focus()
    await mobile.keyboard.press('ArrowRight')
    await expect(mobile).toHaveURL(new RegExp('/' + username + '$'))
    await expect(profile).toBeChecked()
    await mobile.goBack()
    await expect(mobile).toHaveURL(/\/home$/)
    await expect(mobileHome).toBeChecked()
    await mobile.goForward()
    await expect(profile).toBeChecked()
    await mobileHome.tap()
    await expect(mobileHome).toBeChecked()

    const samePageAnimation = await watchNavigationAnimation(mobileHome)
    await mobileHome.tap()
    await expect.poll(() => samePageAnimation.evaluate((motion) => motion.endedOn)).toBe('/home')

    await mobile.emulateMedia({ reducedMotion: 'reduce' })
    await mobile.setViewportSize({ width: 390, height: 844 })
    await mobile.goto('/browse')
    await expect(mobileHome).toHaveAttribute('aria-current', 'page')
    await expect(mobileHome).toBeChecked()
    await mobile.evaluate(() => {
      document.documentElement.style.setProperty('--bottom-nav-safe-area', '34px')
    })
    await expect
      .poll(async () => {
        const dock = (await bar.boundingBox())!
        return dock.y + dock.height
      })
      .toBe(844 - 12 - 34)
    await expect(layout).toHaveCSS('padding-bottom', '110px')
    await more.tap()
    await expect(drawer).toBeVisible()
    expect(await activeAnimations(menuIcon)).toBe(0)
    await drawer.getByRole('button', { name: 'Close menu' }).tap()
    await expect(drawer).toBeHidden()
    await mobile.setViewportSize({ width: 597, height: 1052 })
    await expect.poll(isPageScrollable).toBe(false)
    const beforeCreateDock = await bar.boundingBox()
    const fade = await key.evaluateHandle((indicator) => {
      const playback = { started: false }
      indicator.addEventListener(
        'animationstart',
        (event) => {
          playback.started =
            event.target instanceof HTMLElement &&
            event.target.dataset.slot === 'segmented-control-key'
        },
        { once: true }
      )
      return playback
    })
    await newBet.tap()
    await expect(mobile).toHaveURL(/\/create$/)
    await expect.poll(isPageScrollable).toBe(true)
    expect(await bar.boundingBox()).toEqual(beforeCreateDock)
    expect(await activeAnimations(newBet)).toBe(0)
    expect(await key.evaluate((element) => element.getAnimations().length)).toBe(0)
    await expect.poll(() => fade.evaluate((playback) => playback.started)).toBe(true)

    await mobile.setViewportSize({ width: 768, height: 844 })
    expect((await bar.boundingBox())!.width).toBe(448)
    await mobileHome.tap()
    await expect(mobile).toHaveURL(/\/home$/)
    await expect(mobile.getByRole('combobox', { name: /Search/ })).not.toBeFocused()

    await mobile.evaluate(() => {
      const frame = document.createElement('iframe')
      frame.title = 'Navigation embed'
      frame.width = '390'
      frame.src = '/home'
      document.body.append(frame)
    })
    const embed = mobile.frameLocator('iframe[title="Navigation embed"]')
    await expect(embed.getByRole('combobox', { name: /Search/ })).toBeVisible()
    await expect(embed.getByRole('navigation', { name: 'Bottom navigation' })).toHaveCount(0)
    await expect(embed.getByRole('button', { name: 'More menu' })).toHaveCount(0)
  } finally {
    await mobile.close()
  }

  for (const path of ['/notifications', '/' + username, '/create']) {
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
      await expect(bar.locator('[data-nav-slot]')).toHaveCount(4)
      await expect(bar.getByRole('radio', { name: 'New Bet', exact: true })).toHaveCount(0)
      const frames = await watchBottomBar(bar)
      auth.release()
      await expect(bar.getByRole('radio', { name: 'New Bet', exact: true })).toBeVisible()
      await expect(bar).not.toHaveAttribute('aria-busy', 'true')
      const samples = await frames.evaluate((watch) => watch.stop())
      expect(samples.changed, path).toBe(false)
    } finally {
      auth.release()
      await cold.close()
    }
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
  const account = page.getByRole('tab', { name: 'Account', exact: true })
  const summary = page.getByRole('tab', { name: 'Summary', exact: true })
  const questions = page.getByRole('tab', { name: 'Questions', exact: true })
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

  await page.goto('/home')
  const unlisted = await page.request.post('/api/v0/market/' + market.id + '/update', {
    data: { visibility: 'unlisted' },
  })
  expect(unlisted.ok(), await unlisted.text()).toBe(true)
  await sidebarProfile.click()
  await expect(questions).toHaveCount(0)
  await expect(account).toHaveAttribute('tabindex', '0')
  await expect(
    page.getByRole('tabpanel', { name: 'Account' }).getByRole('button', { name: 'Sign out' })
  ).toBeVisible()

  await page.goto('/home')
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
    await expect(viewer.getByRole('tab', { name: 'Account', exact: true })).toHaveCount(0)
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

    await page.goto('/home')
    await expect(page.getByRole('radio', { name: 'New', exact: true })).toBeChecked()
    await expect(page.getByText(first, { exact: true })).toBeVisible()
    await expect.poll(() => subscribed).toBe(true)
    const liveRefresh = page.waitForRequest((request) => searchEndpoint(new URL(request.url())))
    await createMarket(writer, second)
    await liveRefresh
    await expect(page.locator('[data-market-id]').first()).toContainText(second)

    await page.getByText(first, { exact: true }).click()
    await expect(page).toHaveURL(/will-browse-show-this-existing/)
    await createMarket(writer, third)
    const returnRefresh = page.waitForRequest((request) => searchEndpoint(new URL(request.url())))
    await page.getByRole('link', { name: 'Home', exact: true }).first().click()
    await returnRefresh
    await expect(page.locator('[data-market-id]').first()).toContainText(third)

    await page.goto('/browse?s=score&f=resolved&extra=kept#results')
    await expect(page.getByRole('radio', { name: 'Best', exact: true })).toBeChecked()
    await page.getByRole('button', { name: 'Reset Browse' }).click()
    await expect(page).toHaveURL(/\/browse\?extra=kept#results$/)
    await expect(page.getByRole('radio', { name: 'New', exact: true })).toBeChecked()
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
    const end = page.getByText('No more results', { exact: false })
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
  await page.route(searchEndpoint, (route) => {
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
  const end = page.getByText('No more results', { exact: false })
  const empty = page.getByText('No questions found under this filter.')
  await page.goto('/browse?f=open')
  await expect(page.locator(`[data-market-id="${id}"]`)).toBeVisible()
  await expect(end).toBeVisible()

  // An older matching market appears below an unchanged, exhausted window.
  rows = [fixture, older]
  await refresh()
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
  const question = 'Which followed topic is on this list?'
  const { id } = await createMarket(page, question)
  const result = await page.request.get('/api/search-markets-full', {
    params: { sort: 'newest', term: question },
  })
  expect(result.ok()).toBe(true)
  const [fixture] = (await result.json()).filter((market: { id: string }) => market.id === id)

  let groupId = 'formerly-followed'
  await page.route(groupRolesEndpoint, (route) =>
    route.fulfill({ json: [{ groupId, role: 'member' }] })
  )
  await page.route(searchEndpoint, (route) =>
    route.fulfill({ json: [{ ...fixture, id: groupId }] })
  )

  const setVisible = (visible: boolean) =>
    page.evaluate((visible) => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: !visible,
      })
      document.dispatchEvent(new Event('visibilitychange'))
    }, visible)
  const membership = () => page.waitForResponse((res) => groupRolesEndpoint(new URL(res.url())))
  await Promise.all([membership(), page.goto('/browse?s=score&tf=followed')])
  await expect(page.locator('[data-market-id="formerly-followed"]')).toBeVisible()
  await setVisible(false)
  groupId = 'newly-followed'
  await Promise.all([membership(), setVisible(true)])
  await expect(page.locator('[data-market-id="newly-followed"]')).toBeVisible()
  await expect(page.locator('[data-market-id="formerly-followed"]')).toHaveCount(0)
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
  const keepRow = latch()
  const hideRow = latch()
  const focusElsewhere = latch()
  let sparseResults = hideRow.ready
  let topicResults = 10
  await page.route(searchEndpoint, async (route) => {
    const { searchParams } = new URL(route.request().url())
    const term = searchParams.get('term')
    let count = term === 'ten markets' ? 10 : term === 'nine markets' ? 9 : 0
    if (searchParams.get('gids')) {
      count = topicResults
      await (count === 10 ? keepRow.ready : sparseResults)
    } else if (searchParams.get('topicSlug') === 'local-art') {
      count = 1
    } else if (term === 'ten markets') {
      await ten.ready
    }
    await route.fulfill({
      json: Array.from({ length: count }, (_, i) => ({
        ...market,
        id: market.id + '-' + i,
        question: 'Browse fixture ' + (i + 1),
      })),
    })
  })
  await page.route('**/api/v0/group/local-art?*', (route) =>
    route.fulfill({
      json: { slug: 'local-art', name: 'Local arts and crafts' },
    })
  )

  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/home')
    const search = page.getByRole('combobox', { name: 'Search', exact: true })
    const politics = page.getByRole('button', { name: 'Politics', exact: true })
    const fun = page.getByRole('button', { name: 'Fun', exact: true })
    const tenth = page.getByText('Browse fixture 10', { exact: true })
    const clear = page.getByRole('button', { name: 'Clear topic filter' })
    const requestWithTopic = () =>
      page.waitForRequest((request) => {
        const url = new URL(request.url())
        return searchEndpoint(url) && !!url.searchParams.get('gids')
      })
    await expect(page.getByText('No questions yet.')).toBeVisible()
    await expect(politics).toHaveCount(0)
    await search.fill('nine markets')
    await expect(page.getByText('Browse fixture 9', { exact: true })).toBeVisible()
    await expect(politics).toHaveCount(0)
    const tenRequested = page.waitForRequest((request) => {
      const url = new URL(request.url())
      return searchEndpoint(url) && url.searchParams.get('term') === 'ten markets'
    })
    await search.fill('ten markets')
    await tenRequested
    await expect(politics).toHaveCount(0)
    ten.release()
    await expect(tenth).toBeVisible()

    await fun.focus()
    const topicScroll = () => fun.evaluate((button) => button.parentElement!.scrollLeft)
    await expect.poll(topicScroll).toBeGreaterThan(0)
    const firstRequest = requestWithTopic()
    await fun.press('Enter')
    await firstRequest
    await expect(fun).toBeFocused()
    await expect(tenth).toHaveCount(0)
    keepRow.release()
    await expect(tenth).toBeVisible()
    await expect(fun).toBeFocused()
    await expect.poll(topicScroll).toBeGreaterThan(0)

    topicResults = 9
    const secondRequest = requestWithTopic()
    await politics.press('Enter')
    await secondRequest
    await expect(politics).toBeFocused()
    hideRow.release()
    await expect(clear).toBeFocused()
    await expect(page.getByText('Topic: Politics', { exact: true })).toBeVisible()
    await clear.press('Enter')
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('ten markets')
    await expect(tenth).toBeVisible()

    sparseResults = focusElsewhere.ready
    const thirdRequest = requestWithTopic()
    await fun.press('Enter')
    await thirdRequest
    await search.focus()
    focusElsewhere.release()
    await expect(clear).toBeVisible()
    await expect(search).toBeFocused()

    await page.goto('/home?q=local&tf=local-art')
    await expect(page.getByText('Topic: Local arts and crafts', { exact: true })).toBeVisible()
    await clear.press('Enter')
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('local')
    await expect.poll(() => new URL(page.url()).searchParams.get('tf') ?? '').toBe('')

    await page.goto('/home?q=100%25%20%2B%20caf%C3%A9')
    await expect(search).toHaveValue('100% + café')
    await page.evaluate((key) => {
      localStorage.setItem(key, JSON.stringify({ q: 'saved query', f: 'open' }))
    }, `browse-${userId}-local-state`)
    await page.goto('/browse?extra=kept')
    await expect(search).toHaveValue('')
    await search.fill('100% + café')
    await expect(page).toHaveURL((url) => url.searchParams.get('q') === '100% + café')
    await search.fill('')
    await expect(page).toHaveURL(
      (url) =>
        !url.searchParams.has('q') &&
        url.searchParams.get('f') === 'all' &&
        url.searchParams.get('extra') === 'kept'
    )
  } finally {
    ten.release()
    keepRow.release()
    hideRow.release()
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
  await page.goto('/home')
  const balance = page.locator('dl').filter({
    has: page.getByText('Balance', { exact: true }),
  })
  const netWorth = page.getByRole('button', { name: /Net worth/i })
  await expect(page.getByText('Bronze', { exact: true })).toBeVisible()
  await expect(page.getByText('Predictle', { exact: true })).toBeVisible()
  await expect(netWorth).toContainText('964.5')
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
  await expect(details.locator('dd')).toHaveText([/965$/, /^-.*0\.5$/])
  await expect(details.getByText(/964\.5$/)).toBeVisible()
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
})

test('aligns Notifications and Invitations page headers', async ({ page }) => {
  await signIn(page, 'headers')
  await join(page, 'headers')
  for (const [width, padding] of [
    [1364, '24px'],
    [390, '16px'],
  ] as const) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/notifications')
    const notifications = page.getByRole('heading', {
      name: 'Notifications',
      exact: true,
    })
    await expect(notifications.locator('..')).toHaveCSS('padding-top', padding)
    if (width === 390) {
      await page
        .getByRole('navigation', { name: 'Bottom navigation' })
        .getByRole('radio', { name: 'Home' })
        .click()
      await page.getByRole('button', { name: 'More menu' }).click()
    }
    await page
      .getByRole('navigation', { name: 'Sidebar' })
      .getByRole('link', { name: 'Invites' })
      .click()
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
  const notifications = (url: URL) => url.pathname === '/api/get-notifications'
  const signOut = (url: URL) => url.pathname === '/api/auth/sign-out'
  const sendNotificationResponse = latch()
  const finishSignOut = latch()
  const sessionEnded = latch()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && message.text().includes('Failed to load notifications')) {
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
    await page.goto('/me/account')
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
