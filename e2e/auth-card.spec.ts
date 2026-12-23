import { devices, expect, test, type Locator, type Page } from '@playwright/test'

import { codesSentTo, nextCode } from './codes'

test.use({
  hasTouch: true,
  isMobile: true,
  userAgent: devices['iPhone SE (3rd gen)'].userAgent,
})

test('shows sign-in on the club’s paper in both themes, with nothing moving', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
  await page.goto('/sign-in')

  const email = page.getByLabel('Email', { exact: true })
  await email.click()
  await expect(email).toBeFocused()

  // The page's paper (canvas-50), cream in the Club's style, and the card on
  // it a lighter one (canvas-0).
  const paper = page.locator('body')
  const card = page.getByRole('heading', { name: 'Sign in' }).locator('..')
  await expect(paper).toHaveCSS('background-color', 'rgb(249, 243, 229)')
  await expect(page.getByRole('main')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(card).toHaveCSS('background-color', 'rgb(255, 252, 245)')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(paper).toHaveCSS('background-color', 'rgb(11, 23, 41)')
  await expect(card).toHaveCSS('background-color', 'rgb(16, 30, 50)')

  await expect(page.locator('canvas')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0)
})

test('keeps sign-in, code entry, and onboarding in the visual viewport', async ({ page }) => {
  const address = 'auth-viewport@e2e.test'
  await page.setViewportSize({ width: 390, height: 740 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/sign-in')

  const email = page.getByLabel('Email', { exact: true })
  const send = page.getByRole('button', { name: 'Email me a code' })
  await expect(async () => {
    await email.fill(address)
    await expect(send).toBeEnabled({ timeout: 1000 })
  }).toPass()
  await expectKeyboardFit(page, email, send)

  const seen = codesSentTo(address)
  await send.click()
  const code = page.getByLabel('Code', { exact: true })
  await expect(code).toBeVisible()
  await expectKeyboardFit(page, code, page.getByRole('button', { name: 'Sign in', exact: true }))
  await code.fill(await nextCode(address, seen))

  await expect(page).toHaveURL(/\/onboarding/)
  await expectKeyboardFit(
    page,
    page.getByLabel('Username'),
    page.getByRole('button', { name: 'Join' })
  )
})

async function expectKeyboardFit(page: Page, field: Locator, submit: Locator) {
  const screen = page.getByRole('main')
  const brand = screen.locator('header')
  const height = 196
  const offsetTop = 94
  const fitsScreen = (element: Locator) =>
    expect
      .poll(async () => {
        const box = await element.boundingBox()
        return !!box && box.y >= offsetTop && box.y + box.height <= offsetTop + height
      })
      .toBe(true)

  await field.focus()
  await page.evaluate(
    ({ height, offsetTop }) => {
      const viewport = window.visualViewport!
      Object.defineProperties(viewport, {
        height: { configurable: true, value: height },
        offsetTop: { configurable: true, value: offsetTop },
      })
      viewport.dispatchEvent(new Event('resize'))
      viewport.dispatchEvent(new Event('scroll'))
    },
    { height, offsetTop }
  )

  await expect(screen).toHaveCSS('height', `${height}px`)
  await expect(screen).toHaveCSS('top', `${offsetTop}px`)
  await expect(field).toBeFocused()
  await fitsScreen(field)
  await fitsScreen(brand)
  const brandY = (await brand.boundingBox())?.y
  await submit.scrollIntoViewIfNeeded()
  await fitsScreen(submit)
  expect((await brand.boundingBox())?.y).toBe(brandY)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  await page.evaluate(() => {
    const viewport = window.visualViewport!
    Reflect.deleteProperty(viewport, 'height')
    Reflect.deleteProperty(viewport, 'offsetTop')
    viewport.dispatchEvent(new Event('resize'))
    viewport.dispatchEvent(new Event('scroll'))
  })
  await expect(screen).toHaveCSS('height', '740px')
  await expect(screen).toHaveCSS('top', '0px')
  await expect(field).toBeInViewport()
  await expect(submit).toBeInViewport()
}
