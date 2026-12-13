import type { Page } from '@playwright/test'

/**
 * Makes WebGL 2 unavailable, so the auth pages show their static background.
 * Headless Chromium draws the animated one in software, which slows the page
 * to about 6 frames a second.
 */
export async function withoutWebGL(page: Page) {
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
}
