import { expect, test, type Page } from '@playwright/test'

import { codesSentTo, nextLink } from './codes'
import { openAvatarMenu } from './navigation'
import { withoutWebGL } from './webgl'

const EMAIL = 'auth-history@e2e.test'
const USERNAME = 'onboardingfan_12345678901'
const DESTINATION = '/?from=saved-onboarding'

async function returnToTab(page: Page) {
  await page.bringToFront()
  // Headless Chromium can keep tabs visible without sending a focus event.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
}

test(
  'offers recovery for an incomplete link when signed out',
  { tag: '@webkit-auth' },
  async ({ page }) => {
    await page.goto('/sign-in?next=%2Fhome#code=incomplete')
    await expect(page.getByText("That sign-in link didn't work.")).toBeVisible()
    await expect(page.getByLabel('Email')).toBeVisible()
    expect(new URL(page.url()).hash).toBe('')
  }
)

test(
  'preserves auth destinations and Back in an older browser',
  { tag: '@webkit-auth' },
  async ({ browser, browserName, baseURL }) => {
    // One long walk through sign-in, onboarding and history across several
    // tabs: up to 1.5 minutes in CI, too close to the 2-minute default.
    test.slow()
    const context = await browser.newContext({
      baseURL,
      viewport: { width: 390, height: 844 },
      reducedMotion: 'no-preference',
      extraHTTPHeaders: { 'cf-connecting-ip': '10.0.1.1' },
    })
    const pageErrors: string[] = []
    context.on('weberror', (error) => pageErrors.push(error.error().message))
    try {
      await context.addInitScript(() => {
        Object.defineProperty(window, 'navigation', { value: undefined })
      })

      const requester = await context.newPage()
      const pending = await context.newPage()
      const member = await context.newPage()
      // Headless Chromium draws all three tabs' backgrounds in software.
      // Keep motion enabled for the sign-in and onboarding confetti checks.
      if (browserName === 'chromium')
        await Promise.all([requester, pending, member].map(withoutWebGL))
      await requester.goto('/onboarding?next=' + encodeURIComponent(DESTINATION))
      await expect(requester).toHaveURL(
        (url) => url.pathname === '/sign-in' && url.searchParams.get('next') === DESTINATION
      )
      await pending.goto('/sign-in?next=%2Fhome')
      await expect(pending.getByLabel('Email')).toBeVisible()

      const seen = codesSentTo(EMAIL)
      await requester.bringToFront()
      const send = requester.getByRole('button', { name: 'Email me a code' })
      await expect(async () => {
        await requester.getByLabel('Email').fill(EMAIL)
        await expect(send).toBeEnabled({ timeout: 1000 })
      }).toPass()
      await send.click()
      await expect(requester.getByLabel('Code')).toBeVisible()

      await member.bringToFront()
      await member.goto(await nextLink(EMAIL, seen))
      await expect(member).toHaveURL(
        (url) => url.pathname === '/onboarding' && url.searchParams.get('next') === DESTINATION
      )
      await expect(member.getByTestId('auth-background')).toBeVisible()

      await test.step('a returning tab recognizes an invitee session', async () => {
        await returnToTab(pending)
        await expect(pending).toHaveURL('/onboarding?next=%2Fhome')
      })

      await test.step('onboarding and a returning request tab keep their destination', async () => {
        await member.bringToFront()
        const username = member.getByLabel('Username')
        const join = member.getByRole('button', { name: 'Join' })
        const paddedUsername = `  ${USERNAME}  `
        await expect(async () => {
          await username.fill(paddedUsername)
          await expect(join).toBeEnabled({ timeout: 1000 })
        }).toPass()
        await expect(username).toHaveValue(paddedUsername)
        await expect(member.getByLabel('Display name', { exact: false })).toHaveCount(0)
        // WebKit's default tab order can skip buttons.
        if (browserName === 'webkit') await join.focus()
        else await username.press('Tab')
        await expect(join).toBeFocused()
        await expect(username).toHaveValue(USERNAME)

        await username.fill('   ')
        await expect(join).toBeDisabled()
        // Join explains a username it can't take, and goes nowhere.
        const problem = member
          .getByRole('alert')
          .filter({ hasText: /letters, numbers and underscores/ })
        for (const invalid of ['middle space', `${USERNAME}a`]) {
          await username.fill(invalid)
          await join.click()
          await expect(problem).toBeVisible()
          await expect(username).toHaveAttribute('aria-invalid', 'true')
          await expect(member).toHaveURL(/\/onboarding/)
        }

        let releaseJoin = () => {}
        const pendingJoin = new Promise<void>((resolve) => (releaseJoin = resolve))
        await member.route(
          '**/api/createuser',
          async (route) => {
            await pendingJoin
            await route.continue()
          },
          { times: 1 }
        )
        try {
          await username.fill(paddedUsername)
          await username.press('Enter')
          await expect(join).toHaveAttribute('aria-busy', 'true')
          // Confetti is for a win, not for joining (decision Q34).
          await expect(member.getByTestId('sign-in-confetti')).toHaveCount(0)
        } finally {
          releaseJoin()
        }
        // The welcome page, once, on the way (decision Q29).
        await expect(member).toHaveURL('/welcome?next=' + encodeURIComponent(DESTINATION))
        await member.getByRole('button', { name: 'Skip', exact: true }).click()
        await expect(member).toHaveURL(DESTINATION)
        await expect(member.getByTestId('sign-in-confetti')).toHaveCount(0)
        await expect(member.getByTestId('auth-background')).toHaveCount(0)

        await returnToTab(requester)
        await expect(requester).toHaveURL(DESTINATION)
      })

      await test.step('an incomplete fragment leaves signed-in continuation available', async () => {
        await member.goto('/sign-in?next=' + encodeURIComponent(DESTINATION) + '#code=incomplete')
        await expect(member).toHaveURL(DESTINATION)
      })

      const home = await context.newPage()
      await home.goto('/')
      const profilePath = '/' + USERNAME
      const menu = await openAvatarMenu(home)
      const profile = menu.locator('a[href="' + profilePath + '"]')
      await test.step('a same-origin link in a fresh tab offers Home', async () => {
        await profile.evaluate((link) => link.setAttribute('target', '_blank'))
        const [fresh] = await Promise.all([home.waitForEvent('popup'), profile.click()])
        await expect(fresh).toHaveURL(profilePath)
        expect(new URL(await fresh.evaluate(() => document.referrer)).pathname).toBe('/')
        await expect(fresh.getByRole('link', { name: 'Back to Markets' })).toBeVisible()
        await fresh.close()
        if (!(await profile.isVisible())) await openAvatarMenu(home)
        await profile.evaluate((link) => link.removeAttribute('target'))
      })

      await test.step('a Next link, replacement, and Forward preserve Back', async () => {
        expect(await home.evaluate(() => document.referrer)).toBe('')
        await profile.click()
        await expect(home).toHaveURL(profilePath)
        const back = home.getByRole('button', { name: 'Back', exact: true })
        await expect(back).toBeVisible()

        const updated = profilePath + '?tab=achievements'
        // Profile tabs use Next's shallow replacement.
        await home.getByRole('tab', { name: 'Achievements' }).click()
        await expect(home).toHaveURL(updated)
        await expect(back).toBeVisible()
        await back.click({ timeout: 5000 })
        await expect(home).toHaveURL('/')
        // WebKit changes the history URL before Next renders the destination.
        // Wait for the new page so Forward cannot match the outgoing Back button.
        await expect(home.getByRole('heading', { name: 'Markets', exact: true })).toBeVisible()
        await home.goForward()
        await expect(home).toHaveURL(updated)
        await expect(home.getByRole('tab', { name: 'Achievements' })).toHaveAttribute(
          'aria-selected',
          'true'
        )
        await expect(back).toBeVisible()
        await home.reload()
        await expect(back).toBeVisible()
      })
      expect(pageErrors).toEqual([])
    } finally {
      await context.close()
    }
  }
)
