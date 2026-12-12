import { expect, test } from '@playwright/test'

test('keeps the themed sign-in background when WebGL is unavailable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = new Proxy(
      HTMLCanvasElement.prototype.getContext,
      {
        apply(getContext, canvas, args) {
          return args[0] === 'webgl2'
            ? null
            : Reflect.apply(getContext, canvas, args)
        },
      }
    )
  })

  await page.goto('/sign-in')
  const background = page.getByTestId('auth-background')
  await expect(background).toHaveAttribute('aria-hidden', 'true')
  await expect(background).toHaveCSS('pointer-events', 'none')
  await expect(background.locator('canvas')).toBeAttached()
  await expect(background).toHaveCSS('background-image', /radial-gradient/)
  await expect(background).toHaveCSS('height', '640px')
  await expect(background).toHaveCSS('width', '320px')

  const topFade = () =>
    background.evaluate((element) =>
      getComputedStyle(element, '::after').getPropertyValue('background-image')
    )
  expect(await topFade()).toContain('rgb(244, 243, 251)')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(topFade).toContain('rgb(30, 41, 59)')

  const email = page.getByLabel('Email', { exact: true })
  await email.click()
  await expect(email).toBeFocused()
})
