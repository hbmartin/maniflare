import {
  devices,
  expect,
  test,
  type Locator,
  type Page,
} from '@playwright/test'

import { codesSentTo, nextCode } from './codes'

test.use({
  hasTouch: true,
  isMobile: true,
  userAgent: devices['iPhone SE (3rd gen)'].userAgent,
})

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

test('keeps sign-in, code entry, and onboarding in the visual viewport', async ({
  page,
}) => {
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
  await expectKeyboardFit(
    page,
    code,
    page.getByRole('button', { name: 'Sign in', exact: true })
  )
  await code.fill(await nextCode(address, seen))

  await expect(page).toHaveURL(/\/onboarding/)
  await expectKeyboardFit(
    page,
    page.getByLabel('Display name (optional)'),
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
        return (
          !!box &&
          box.y >= offsetTop &&
          box.y + box.height <= offsetTop + height
        )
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

test('keeps animating, responds to touch and resumes after suspension', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 640 })
  await page.emulateMedia({
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  await observeShader(page)
  await page.goto('/sign-in')
  const background = page.getByTestId('auth-background')
  const canvas = background.locator('canvas')
  const surface = background.locator('..')
  const metrics = () => readShader(page)

  await expect
    .poll(async () => (await metrics()).framesAfterFourSeconds)
    .toBeGreaterThan(1)
  await page.touchscreen.tap(100, 470)
  await expect.poll(async () => (await metrics()).pulse).toBeGreaterThan(0.4)

  const touch = {
    pointerId: 7,
    pointerType: 'touch',
    isPrimary: true,
    bubbles: true,
  }
  await surface.dispatchEvent('pointerdown', {
    ...touch,
    clientX: 90,
    clientY: 470,
  })
  await surface.dispatchEvent('pointermove', {
    ...touch,
    clientX: 220,
    clientY: 500,
  })
  const pixelRatio = await canvas.evaluate(
    (element: HTMLCanvasElement) => element.width / element.clientWidth
  )
  await expect
    .poll(async () => (await metrics()).touchX)
    .toBeGreaterThan(200 * pixelRatio)
  await expect
    .poll(async () => (await metrics()).touchStrength)
    .toBeGreaterThan(0.8)
  await surface.dispatchEvent('pointercancel', touch)
  await expect
    .poll(async () => (await metrics()).touchStrength)
    .toBeLessThan(0.05)

  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      value: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const hiddenDraws = (await metrics()).draws
  await waitForFrames(page)
  expect((await metrics()).draws).toBe(hiddenDraws)
  await page.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect
    .poll(async () => (await metrics()).draws)
    .toBeGreaterThan(hiddenDraws)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect
    .poll(async () => {
      const draws = (await metrics()).draws
      await waitForFrames(page)
      return (await metrics()).draws === draws
    })
    .toBe(true)
  const still = await metrics()
  await page.touchscreen.tap(110, 470)
  await waitForFrames(page)
  expect((await metrics()).draws).toBe(still.draws)
  expect((await metrics()).pulse).toBe(0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect
    .poll(async () => (await metrics()).draws)
    .toBeGreaterThan(still.draws)

  await test.step('restores the renderer when the browser supports simulated context loss', async () => {
    const canLoseContext = await canvas.evaluate(
      (element: HTMLCanvasElement) => {
        const loss = element
          .getContext('webgl2')
          ?.getExtension('WEBGL_lose_context')
        if (!loss) return false
        element.addEventListener(
          'restore-auth-context',
          () => loss.restoreContext(),
          { once: true }
        )
        loss.loseContext()
        return true
      }
    )
    if (!canLoseContext) return

    await expect(canvas).toHaveCSS('visibility', 'hidden')
    const lostDraws = (await metrics()).draws
    await canvas.dispatchEvent('restore-auth-context')
    await expect(canvas).toHaveCSS('visibility', 'visible')
    await expect
      .poll(async () => (await metrics()).draws)
      .toBeGreaterThan(lostDraws)
  })
})

type ShaderMetrics = {
  draws: number
  framesAfterFourSeconds: number
  pulse: number
  touchX: number
  touchStrength: number
}

async function observeShader(page: Page) {
  await page.addInitScript(() => {
    const metrics: ShaderMetrics = {
      draws: 0,
      framesAfterFourSeconds: 0,
      pulse: 0,
      touchX: 0,
      touchStrength: 0,
    }
    Object.defineProperty(window, 'authShaderMetrics', { value: metrics })
    const names = new WeakMap<WebGLUniformLocation, string>()
    const gl = WebGL2RenderingContext.prototype
    const { drawArraysInstanced, getUniformLocation, uniform1f, uniform4f } = gl
    let firstFrameAt: number | undefined

    // Exercise the renderer on software WebGL in headless browsers.
    HTMLCanvasElement.prototype.getContext = new Proxy(
      HTMLCanvasElement.prototype.getContext,
      {
        apply(getContext, canvas, args) {
          if (args[0] === 'webgl2') {
            args[1] = { ...args[1], failIfMajorPerformanceCaveat: false }
          }
          return Reflect.apply(getContext, canvas, args)
        },
      }
    )
    gl.drawArraysInstanced = function (mode, first, count, instances) {
      drawArraysInstanced.call(
        this,
        mode,
        first,
        count,
        Math.min(instances, 128)
      )
    }
    gl.getUniformLocation = function (program, name) {
      const location = getUniformLocation.call(this, program, name)
      if (location) names.set(location, name)
      return location
    }
    gl.uniform1f = function (location, value) {
      if (location && names.get(location) === 'uFrame') {
        metrics.draws++
        const now = performance.now()
        firstFrameAt ??= now
        if (now - firstFrameAt > 4000) metrics.framesAfterFourSeconds++
      }
      uniform1f.call(this, location, value)
    }
    gl.uniform4f = function (location, x, y, z, w) {
      const name = location && names.get(location)
      if (name === 'uPulse') metrics.pulse = z
      if (name === 'uHover') {
        metrics.touchX = x
        metrics.touchStrength = w
      }
      uniform4f.call(this, location, x, y, z, w)
    }
  })
}

async function readShader(page: Page) {
  return page.evaluate(
    () =>
      (window as typeof window & { authShaderMetrics: ShaderMetrics })
        .authShaderMetrics
  )
}

async function waitForFrames(page: Page) {
  await page.evaluate(async () => {
    for (let frame = 0; frame < 8; frame++) {
      await new Promise(requestAnimationFrame)
    }
  })
}
