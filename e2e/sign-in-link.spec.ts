import { expect, test, type Page } from '@playwright/test'

import { codesSentTo, nextCode, nextLink } from './codes'
import { withoutWebGL } from './webgl'

const EMAIL = 'member@example.test'
const CODE = '654321'
const NEXT = '/member/example?tab=bets'
const SEND_CODE = '**/api/auth/email-otp/send-verification-otp*'
const VERIFY_CODE = '**/api/auth/sign-in/email-otp'
const VERIFY_INVITATION = '**/api/auth/sign-in/invitation'
const me = (url: URL) => url.pathname === '/api/v0/me'
const getSession = (url: URL) => url.pathname === '/api/auth/get-session'
// What Better Auth answers for a code past its 10 minutes.
const EXPIRED = { code: 'OTP_EXPIRED', message: 'OTP expired' }

function signInLink(requestId?: string) {
  const hash = new URLSearchParams({ email: EMAIL, code: CODE, next: NEXT })
  if (requestId) hash.set('requestId', requestId)
  return '/sign-in#' + hash.toString()
}

async function expectScrubbed(page: Page) {
  expect(new URL(page.url()).hash).toBe('')
  const state = await page.evaluate(() => JSON.stringify(history.state))
  expect(state).not.toContain(CODE)
  expect(state).not.toContain(encodeURIComponent(EMAIL))
}

async function requestCodeFromPage(page: Page, email: string, next?: string) {
  await page.goto(next ? '/sign-in?next=' + encodeURIComponent(next) : '/sign-in')
  const send = page.getByRole('button', { name: 'Email me a code' })
  await expect(async () => {
    await page.getByLabel('Email').fill(email)
    await expect(send).toBeEnabled({ timeout: 1000 })
  }).toPass()
  const sent = page.waitForRequest(SEND_CODE)
  await send.click()
  await expect(page.getByLabel('Code')).toBeVisible()
  return (await sent).headers()['x-maniflare-sign-in-request']
}

/** Asks for a code on the sign-in page with a mocked delivery. */
async function requestCode(page: Page) {
  await page.route(me, (route) => route.fulfill({ status: 401, json: {} }))
  await page.route(SEND_CODE, (route) => route.fulfill({ json: { success: true } }))
  const requestId = await requestCodeFromPage(page, EMAIL)
  expect(requestId).toMatch(/^[a-f0-9]{32}$/)
  return requestId
}

test('sparkles a sign-in button while the mouse is over it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // The animated background, drawn in software, would slow the sparkle.
  await withoutWebGL(page)
  // tsparticles draws on an OffscreenCanvas made from the <canvas>, which can
  // no longer be read itself: keep each one, to read its pixels.
  await page.addInitScript(() => {
    const transfer = HTMLCanvasElement.prototype.transferControlToOffscreen
    const offscreen = new WeakMap<HTMLCanvasElement, OffscreenCanvas>()
    Object.assign(window, { offscreen })
    HTMLCanvasElement.prototype.transferControlToOffscreen = function () {
      const canvas = transfer.call(this)
      offscreen.set(this, canvas)
      return canvas
    }
  })
  await page.goto('/sign-in')
  const send = page.getByRole('button', { name: 'Email me a code' })
  await expect(async () => {
    await page.getByLabel('Email').fill(EMAIL)
    await expect(send).toBeEnabled({ timeout: 1000 })
  }).toPass()

  await send.hover()
  const canvas = send.locator('canvas')
  await expect(canvas).toHaveCount(1)
  // The effect loads only the plugins it uses, and one left out stops it
  // without an error on the page: check that particles are drawn.
  await expect
    .poll(
      () =>
        canvas.evaluate((element: HTMLCanvasElement) => {
          const { offscreen } = window as unknown as {
            offscreen: WeakMap<HTMLCanvasElement, OffscreenCanvas>
          }
          const drawn = offscreen.get(element)
          const context = drawn?.getContext('2d')
          if (!drawn || !context) return 0
          const { data } = context.getImageData(0, 0, drawn.width, drawn.height)
          let painted = 0
          for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha] > 0) painted++
          return painted
        }),
      { timeout: 10_000 }
    )
    .toBeGreaterThan(0)

  await page.mouse.move(0, 0)
  await expect(canvas).toHaveCount(0)
})

test('shows full-screen confetti for manual sign-in submissions', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // The confetti moves once per frame: at the frame rate the animated
  // background leaves it, it would still be falling when the test checks.
  await withoutWebGL(page)

  let sends = 0
  let releaseSend = () => {}
  const pending = new Promise<void>((resolve) => (releaseSend = resolve))
  await page.route(SEND_CODE, async (route) => {
    sends++
    await pending
    await route.fulfill({ json: { success: true } })
  })
  await page.route(VERIFY_CODE, (route) => route.fulfill({ status: 400, json: EXPIRED }))

  await page.goto('/sign-in')
  const confetti = page.getByTestId('sign-in-confetti')
  const send = page.getByRole('button', { name: 'Email me a code' })
  await send.evaluate((button: HTMLButtonElement) => button.click())
  await expect(confetti).toHaveCount(0)
  await expect(async () => {
    await page.getByLabel('Email').fill(EMAIL)
    await expect(send).toBeEnabled({ timeout: 1000 })
  }).toPass()

  try {
    await send.click()
    await expect(send).toBeDisabled()
    await expect(confetti).toBeVisible()
    await expect(confetti).toHaveCSS('position', 'fixed')
    await expect(confetti).toHaveCSS('pointer-events', 'none')
    await expect(confetti).toHaveCSS('width', '320px')
    await expect(confetti).toHaveCSS('height', '640px')
  } finally {
    releaseSend()
  }

  const code = page.getByLabel('Code', { exact: true })
  await expect(code).toBeFocused()
  await expect(confetti).toBeVisible()
  expect(sends).toBe(1)
  await expect(confetti).toHaveCount(0)

  // A complete code submits itself, with confetti too.
  await code.fill(CODE)
  await expect(confetti).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: EXPIRED.message })).toBeVisible()
  await expect(confetti).toHaveCount(0)

  const verification = page.waitForRequest(VERIFY_CODE)
  await page.getByRole('button', { name: 'Sign in', exact: true }).press('Enter')
  await verification
  await expect(confetti).toBeVisible()
})

test('plays no confetti for a form the browser stops', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  let sends = 0
  await page.route(SEND_CODE, (route) => {
    sends++
    return route.fulfill({ json: { success: true } })
  })

  await page.goto('/sign-in')
  const email = page.getByLabel('Email', { exact: true })
  const send = page.getByRole('button', { name: 'Email me a code' })
  await expect(async () => {
    await email.fill('invalid-email')
    await expect(send).toBeEnabled({ timeout: 1000 })
  }).toPass()
  await send.click()
  await email.press('Enter')
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)))
  await expect(page.getByTestId('sign-in-confetti')).toHaveCount(0)
  expect(sends).toBe(0)

  await email.fill(EMAIL)
  await send.click()
  await expect(page.getByTestId('sign-in-confetti')).toBeVisible()
  await expect(page.getByLabel('Code', { exact: true })).toBeVisible()
  expect(sends).toBe(1)
})

// An extension that blocks canvas, or Safari past its canvas memory, gives
// the confetti no 2D context; react-confetti then throws as it mounts.
test('completes sign-in submissions and retries confetti after a canvas failure', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await withoutWebGL(page)
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      type: string,
      ...rest: unknown[]
    ) {
      return type === '2d' && document.documentElement.dataset.allowConfetti !== 'true'
        ? null
        : (getContext as (...args: unknown[]) => unknown).call(this, type, ...rest)
    } as typeof getContext
  })
  const pageErrors: Error[] = []
  page.on('pageerror', (error) => pageErrors.push(error))
  let sends = 0
  await page.route(SEND_CODE, (route) => {
    sends++
    return route.fulfill({ json: { success: true } })
  })

  await page.goto('/sign-in')
  const send = page.getByRole('button', { name: 'Email me a code' })
  await expect(async () => {
    await page.getByLabel('Email').fill(EMAIL)
    await expect(send).toBeEnabled({ timeout: 1000 })
  }).toPass()
  await send.click()
  const code = page.getByLabel('Code', { exact: true })
  await expect(code).toBeFocused()
  expect(sends).toBe(1)
  const verify = page.waitForRequest(VERIFY_CODE)
  await page.route(VERIFY_CODE, (route) => route.fulfill({ status: 400, json: EXPIRED }))
  await page.evaluate(() => {
    document.documentElement.dataset.allowConfetti = 'true'
  })
  await code.fill('123456')
  await verify
  await expect(page.getByTestId('sign-in-confetti')).toBeVisible()
  await expect(page.getByText('Something went wrong')).toHaveCount(0)
  expect(pageErrors).toEqual([])
})

test(
  'automatically submits typed, pasted, and autofilled codes',
  { tag: '@webkit-auth' },
  async ({ page, context, browserName }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    if (browserName !== 'webkit') {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    }

    let sends = 0
    await page.route(SEND_CODE, (route) => {
      sends++
      return route.fulfill({ json: { success: true } })
    })
    const submissions: unknown[] = []
    let finishVerification = () => {}
    const pending = new Promise<void>((resolve) => (finishVerification = resolve))
    await page.route(VERIFY_CODE, async (route) => {
      submissions.push(route.request().postDataJSON())
      await pending
      await route.fulfill({ status: 400, json: EXPIRED })
    })

    await page.goto('/sign-in')
    const email = page.getByLabel('Email', { exact: true })
    const send = page.getByRole('button', { name: 'Email me a code' })
    await expect(email).toHaveAttribute('autocomplete', 'email')
    await expect(async () => {
      await email.fill('invalid-email')
      await expect(send).toBeEnabled({ timeout: 1000 })
    }).toPass()
    await email.press('Enter')
    expect(await email.evaluate((el: HTMLInputElement) => el.validity.typeMismatch)).toBe(true)
    expect(sends).toBe(0)

    await email.fill(EMAIL)
    await send.hover()
    await expect(send.locator('canvas')).toHaveCount(0)
    await email.press('Enter')

    const code = page.getByLabel('Code', { exact: true })
    const submit = page.getByRole('button', { name: 'Sign in', exact: true })
    await expect(code).toBeFocused()
    await expect(page.getByTestId('sign-in-confetti')).toHaveCount(0)
    await expect(code).toHaveAttribute('autocomplete', 'one-time-code')
    const otp = page.locator('[data-input-otp-container]')
    const slots = otp.locator('[data-slot="input-otp-slot"]')
    await expect(slots).toHaveCount(6)
    await expect(slots.first()).toHaveAttribute('data-active', 'true')
    await expect(slots.first().locator(':scope > *')).toHaveCount(0)
    const separator = otp.getByText('-', { exact: true })
    await expect(separator).toBeVisible()
    await expect(separator).toHaveAttribute('aria-hidden', 'true')
    expect(await page.locator('html').evaluate((el) => el.scrollWidth)).toBe(320)

    await code.pressSequentially('06a543')
    await expect(code).toHaveValue('06543')
    await expect(submit).toBeDisabled()
    await code.press('Enter')
    expect(submissions).toEqual([])

    const typedCode = '065432'
    try {
      await code.press('2')
      await expect(code).toHaveValue(typedCode)
      await expect(slots).toHaveText(typedCode.split(''))
      await expect(submit).toHaveAttribute('aria-busy', 'true')
      await expect(submit).toBeDisabled()
      await code.press('Enter')
    } finally {
      finishVerification()
    }
    const alert = page.getByRole('alert').filter({ hasText: EXPIRED.message })
    await expect(alert).toBeVisible()
    expect(submissions).toEqual([{ email: EMAIL, otp: typedCode }])

    const pasteCode = async (value: string) => {
      await code.selectText()
      if (browserName === 'webkit') {
        // Playwright WebKit does not grant clipboard-write permission.
        await code.evaluate((input, text) => {
          const data = new DataTransfer()
          data.setData('text/plain', text)
          input.dispatchEvent(
            new ClipboardEvent('paste', {
              clipboardData: data,
              bubbles: true,
              cancelable: true,
            })
          )
        }, value)
        return
      }
      await page.evaluate((text) => navigator.clipboard.writeText(text), value)
      await code.press('ControlOrMeta+V')
    }
    await pasteCode('045-678')
    await expect.poll(() => submissions.length).toBe(2)
    await expect(alert).toBeVisible()
    await expect(code).toHaveValue('045678')

    // A copied code often brings a newline or spaces with it.
    const messyPaste = ' 012 345\n'
    const cleanedCode = '012345'
    await pasteCode(messyPaste)
    await expect.poll(() => submissions.length).toBe(3)
    await expect(code).toHaveValue(cleanedCode)
    await expect(alert).toBeVisible()

    // Autofill supplies the full value in one input event, as fill does here.
    const autofilledCode = '098765'
    await code.fill(autofilledCode)
    await expect.poll(() => submissions.length).toBe(4)
    await expect(alert).toBeVisible()
    expect(submissions).toEqual(
      [typedCode, '045678', cleanedCode, autofilledCode].map((otp) => ({
        email: EMAIL,
        otp,
      }))
    )

    await page.getByRole('button', { name: 'Use another email' }).click()
    await expect(email).toBeFocused()
    await expect(email).toHaveValue(EMAIL)
    await send.click()
    await expect(code).toHaveValue('')
    await expect(submit).toBeDisabled()
  }
)

test(
  'scrubs an invitation link and offers a code if it has expired',
  { tag: '@webkit-auth' },
  async ({ page }) => {
    const token = 'ab'.repeat(32)
    const hash = new URLSearchParams({ email: EMAIL, invitationToken: token })
    await page.route(VERIFY_INVITATION, (route) =>
      route.fulfill({
        status: 400,
        json: {
          code: 'INVITATION_LINK_REJECTED',
          message: 'This invitation link is no longer available.',
        },
      })
    )
    let verifications = 0
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/api/auth/sign-in/invitation') verifications++
    })
    await page.goto('/sign-in#' + hash.toString())
    // A link scanner that loads the page doesn't use the invitation up.
    const confirm = page.getByRole('button', { name: `Sign in as ${EMAIL}` })
    await expect(confirm).toBeVisible()
    await expectScrubbed(page)
    expect(verifications).toBe(0)

    const verification = page.waitForRequest(VERIFY_INVITATION)
    await confirm.click()
    const request = await verification
    expect(request.headers()['x-maniflare-automatic-sign-in']).toBeUndefined()
    expect(request.postDataJSON()).toEqual({ email: EMAIL, token })
    await expect(
      page.getByRole('alert').filter({
        hasText: 'This invitation link is no longer available.',
      })
    ).toBeVisible()
    await expect(page.getByLabel('Email')).toHaveValue(EMAIL)
    await expect(page.getByRole('button', { name: 'Email me a code' })).toBeEnabled()
    await expectScrubbed(page)
    expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(token)
  }
)

test(
  'opens onboarding as soon as a confirmed invitation signs in',
  { tag: '@webkit-auth' },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const hash = new URLSearchParams({
      email: EMAIL,
      invitationToken: 'ab'.repeat(32),
    })
    const requests: string[] = []
    await page.route(VERIFY_INVITATION, (route) => {
      requests.push('invitation')
      return route.fulfill({ json: { success: true } })
    })
    await page.route(SEND_CODE, (route) => {
      requests.push('code')
      return route.abort()
    })
    await page.route(me, (route) => {
      requests.push('profile')
      return route.abort()
    })
    await page.route('**/onboarding', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Username setup</h1>' })
    )

    await page.goto('/sign-in#' + hash.toString())
    const confirm = page.getByRole('button', { name: `Sign in as ${EMAIL}` })
    await expect(confirm).toBeVisible()
    expect(requests).toEqual([])
    await confirm.click()
    await expect(page).toHaveURL('/onboarding')
    await expect(page.getByRole('heading', { name: 'Username setup' })).toBeVisible()
    expect(requests).toEqual(['invitation'])
  }
)

test(
  'redeems a link opened in the tab that requested it',
  { tag: '@webkit-auth' },
  async ({ page }) => {
    await page.route(getSession, (route) => route.fulfill({ json: null }))
    await page.route(VERIFY_CODE, (route) =>
      route.request().headers()['x-maniflare-automatic-sign-in']
        ? route.fulfill({
            status: 409,
            json: { code: 'SIGN_IN_CONFIRMATION_REQUIRED' },
          })
        : route.fulfill({ status: 400, json: EXPIRED })
    )
    const requestId = await requestCode(page)

    const verification = page.waitForRequest(VERIFY_CODE)
    expect(await page.goto(signInLink(requestId))).toBeNull()
    expect((await verification).headers()['x-maniflare-automatic-sign-in']).toBe('1')
    const confirm = page.getByRole('button', { name: `Sign in as ${EMAIL}` })
    await expect(confirm).toBeVisible()
    await expectScrubbed(page)
    const confirmed = page.waitForRequest(VERIFY_CODE)
    await confirm.click()
    expect((await confirmed).headers()['x-maniflare-automatic-sign-in']).toBeUndefined()
    await expect(page.getByText("That sign-in link didn't work.")).toBeVisible()
  }
)

// Temporary failures can leave the code usable. A rejected code sends the
// visitor back to the email form.
test(
  'keeps the link when signing in fails for another reason',
  { tag: '@webkit-auth' },
  async ({ page }) => {
    await page.route(getSession, (route) => route.fulfill({ json: null }))
    const answers = [
      {
        status: 429,
        json: { message: 'Too many requests. Please try again later.' },
      },
      { status: 503, json: { message: 'The service is unavailable' } },
      { status: 400, json: EXPIRED },
    ]
    let verifications = 0
    await page.route(VERIFY_CODE, (route) => route.fulfill(answers[verifications++]))
    const requestId = await requestCode(page)

    await page.goto(signInLink(requestId))
    const confirm = page.getByRole('button', { name: `Sign in as ${EMAIL}` })
    await expect(page.getByText('Too many requests. Please try again later.')).toBeVisible()
    await expect(confirm).toBeVisible()
    expect(verifications).toBe(1)

    await confirm.click()
    await expect(page.getByText('The service is unavailable')).toBeVisible()
    await expect(confirm).toBeVisible()
    expect(verifications).toBe(2)

    await confirm.click()
    await expect(page.getByText("That sign-in link didn't work.")).toBeVisible()
    await expect(page.getByLabel('Email')).toHaveValue(EMAIL)
    expect(verifications).toBe(3)
  }
)

test('retries a bodyless server failure with the same code', async ({ page }) => {
  const submissions: unknown[] = []
  await page.route(VERIFY_CODE, (route) => {
    submissions.push(route.request().postDataJSON())
    return submissions.length === 1
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: { user: { email: EMAIL } } })
  })
  const requestId = await requestCode(page)
  await page.route(me, (route) => route.fulfill({ json: {} }))
  await page.route(
    (url) => url.pathname === '/member/example',
    (route) => route.fulfill({ contentType: 'text/html', body: '' })
  )
  await page.goto(signInLink(requestId))

  await expect(
    page.getByText('Sign-in is temporarily unavailable. Please try again.')
  ).toBeVisible()
  await page.getByRole('button', { name: `Sign in as ${EMAIL}` }).click()
  await expect(page).toHaveURL(NEXT)
  expect(submissions).toEqual([
    { email: EMAIL, otp: CODE },
    { email: EMAIL, otp: CODE },
  ])
})

for (const { code, message } of [
  {
    code: 'SIGN_IN_INVITATION_REQUIRED',
    message: 'This email has no invitation',
  },
  {
    code: 'SIGN_IN_ACCOUNT_DEACTIVATED',
    message: 'This email belongs to a deactivated member',
  },
]) {
  test(`returns to the email form after ${message.toLowerCase()}`, async ({ page }) => {
    await page.route(VERIFY_CODE, (route) =>
      route.fulfill({ status: 403, json: { code, message } })
    )
    const requestId = await requestCode(page)
    await page.goto(signInLink(requestId))

    await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible()
    await expect(page.getByLabel('Email')).toHaveValue(EMAIL)
    await expect(page.getByRole('button', { name: `Sign in as ${EMAIL}` })).toHaveCount(0)
    const replacement = page.waitForRequest(SEND_CODE)
    await page.getByRole('button', { name: 'Email me a code' }).click()
    expect(new URL((await replacement).url()).searchParams.get('next')).toBe(NEXT)
  })
}

test('confirms an unbound link and preserves next on a replacement request', async ({ page }) => {
  let verifications = 0
  await page.route(VERIFY_CODE, (route) => {
    verifications++
    return route.fulfill({ status: 400, json: EXPIRED })
  })
  await page.route(SEND_CODE, (route) => route.fulfill({ json: { success: true } }))
  await page.goto(signInLink('0123456789abcdef0123456789abcdef'))
  const confirm = page.getByRole('button', { name: `Sign in as ${EMAIL}` })
  await expect(confirm).toBeVisible()
  await expectScrubbed(page)
  expect(verifications).toBe(0)

  const verification = page.waitForRequest(VERIFY_CODE)
  await confirm.click()
  expect((await verification).headers()['x-maniflare-automatic-sign-in']).toBeUndefined()
  await expect(page.getByText("That sign-in link didn't work.")).toBeVisible()
  await expect(page.getByLabel('Email')).toHaveValue(EMAIL)
  const replacement = page.waitForRequest(SEND_CODE)
  await page.getByRole('button', { name: 'Email me a code' }).click()
  expect(new URL((await replacement).url()).searchParams.get('next')).toBe(NEXT)
})

test('keeps the destination when a pending invitee opens a link', async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([
    {
      name: 'maniflare.session_token',
      value: 'pending.session',
      url: baseURL!,
    },
  ])
  await page.route(me, (route) =>
    route.fulfill({
      status: 403,
      json: { message: 'Pick a username', details: { onboarding: true } },
    })
  )
  // The API doesn't know this session, so the real onboarding page would
  // send the visitor to sign in again: only where the link goes matters.
  await page.route(
    (url) => url.pathname === '/onboarding',
    (route) => route.fulfill({ contentType: 'text/html', body: '' })
  )
  let finishVerification!: () => void
  const verifying = new Promise<void>((resolve) => {
    finishVerification = resolve
  })
  await page.route(VERIFY_CODE, async (route) => {
    await verifying
    await route.fulfill({ json: { user: { email: EMAIL } } })
  })
  await page.goto(signInLink())
  const confirm = page.getByRole('button', { name: `Sign in as ${EMAIL}` })
  await expect(confirm).toBeVisible()
  await page.evaluate(() => {
    localStorage.setItem('CACHED_USER_KEY_V2', 'previous profile')
    localStorage.setItem('a preference', 'kept')
  })
  const verification = page.waitForRequest(VERIFY_CODE)
  await confirm.click()
  try {
    await verification
    await expect(page.getByRole('status')).toHaveText(`Signing you in as ${EMAIL}…`)
    await expect(page).toHaveURL(/\/sign-in$/)
    expect(await page.evaluate(() => localStorage.getItem('CACHED_USER_KEY_V2'))).toBe(
      'previous profile'
    )
  } finally {
    finishVerification()
  }
  await expect(page).toHaveURL(
    (url) => url.pathname === '/onboarding' && url.searchParams.get('next') === NEXT
  )
  expect(await page.evaluate(() => localStorage.getItem('CACHED_USER_KEY_V2'))).toBeNull()
  expect(await page.evaluate(() => localStorage.getItem('a preference'))).toBe('kept')
})

// A visitor whose session ended lands here; the last member's cached
// profile (email, blocks, settings) shouldn't stay behind in the browser.
test('forgets the cached profile when no one is signed in', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('CACHED_USER_KEY_V2', 'previous profile')
    localStorage.setItem('a preference', 'kept')
  })
  await page.goto('/sign-in')
  await expect(page.getByLabel('Email')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('CACHED_USER_KEY_V2')))
    .toBeNull()
  expect(await page.evaluate(() => localStorage.getItem('a preference'))).toBe('kept')
})

async function onboardLinkFixture(page: Page, username: string, next: string) {
  const join = page.getByRole('button', { name: 'Join' })
  await expect(async () => {
    await page.getByLabel('Username').fill(username)
    await expect(join).toBeEnabled({ timeout: 1000 })
  }).toPass()
  await join.click()
  // A new Member sees the welcome page once, on the way (decision Q29).
  await expect(page).toHaveURL('/welcome?next=' + encodeURIComponent(next))
  await page.getByRole('button', { name: 'Skip', exact: true }).click()
  await expect(page).toHaveURL(next)
}

/** The automatic-sign-in header of each code redemption the page sends. */
async function watchVerifications(page: Page) {
  const headers: (string | undefined)[] = []
  await page.route(VERIFY_CODE, async (route) => {
    headers.push(route.request().headers()['x-maniflare-automatic-sign-in'])
    await route.continue()
  })
  return headers
}

test('redeems a requested link on a fresh signed-out page without a session lookup', async ({
  page,
  context,
}) => {
  const requestId = await requestCode(page)
  const fresh = await context.newPage()
  let sessionLookups = 0
  await fresh.route(getSession, (route) => {
    sessionLookups++
    return route.fulfill({ json: null })
  })
  await fresh.route(VERIFY_CODE, (route) => route.fulfill({ status: 400, json: EXPIRED }))

  const verification = fresh.waitForRequest(VERIFY_CODE)
  await fresh.goto(signInLink(requestId))
  expect((await verification).headers()['x-maniflare-automatic-sign-in']).toBe('1')
  await expect(fresh.getByText("That sign-in link didn't work.")).toBeVisible()
  expect(sessionLookups).toBe(0)
})

test('goes on as the same account and recovers from session changes', async ({
  browser,
  baseURL,
}) => {
  // A dozen sign-ins, each in a fresh context: about 1.5 minutes in CI, too
  // close to the 2-minute default.
  test.slow()
  const currentEmail = 'sign-in-current@e2e.test'
  const switchEmail = 'sign-in-switch@e2e.test'
  const next = '/?from=sign-in-link'
  const onboarding = '/onboarding?next=' + encodeURIComponent(next)
  // This multi-tab test checks session handling. Stop the animated
  // backgrounds from competing with the browser actions in CI.
  const current = await browser.newContext({
    baseURL,
    reducedMotion: 'reduce',
    extraHTTPHeaders: { 'cf-connecting-ip': '10.0.2.1' },
  })
  try {
    const signedOutTab = await current.newPage()
    await signedOutTab.goto('/sign-in')
    await expect(signedOutTab.getByLabel('Email')).toBeVisible()

    const currentPage = await current.newPage()
    const seen = codesSentTo(currentEmail)
    await requestCodeFromPage(currentPage, currentEmail, next)
    const typedCodeLink = await nextLink(currentEmail, seen)
    await currentPage.getByLabel('Code').fill(await nextCode(currentEmail, seen))
    await expect(currentPage).toHaveURL(onboarding)
    const initialSession = await currentPage.request.get('/api/auth/get-session')
    const {
      session: { id: currentSessionId },
    } = await initialSession.json()
    expect(typeof currentSessionId).toBe('string')

    await test.step('a tab loaded signed out sends the signed-in invitee to onboarding', async () => {
      const headers = await watchVerifications(signedOutTab)
      expect(await signedOutTab.goto(typedCodeLink)).toBeNull()
      await expect(signedOutTab).toHaveURL(onboarding)
      expect(headers).toEqual([])
      const session = await signedOutTab.request.get('/api/auth/get-session')
      expect(await session.json()).toMatchObject({
        session: { id: currentSessionId },
      })
      await signedOutTab.close()
    })

    await test.step("retry the invitee's session check without using the code", async () => {
      const linkPage = await current.newPage()
      const headers = await watchVerifications(linkPage)
      // The second lookup is the one after the onboarding check.
      let lookups = 0
      await linkPage.route(getSession, (route) =>
        ++lookups === 2 ? route.fulfill({ status: 503 }) : route.fallback()
      )
      await linkPage.goto(typedCodeLink)
      await expect(
        linkPage.getByText('Could not check your session. Please try again.')
      ).toBeVisible()
      expect(headers).toEqual([])
      await linkPage.getByRole('button', { name: 'Continue', exact: true }).click()
      await expect(linkPage).toHaveURL(onboarding)
      expect(headers).toEqual([])
      const session = await linkPage.request.get('/api/auth/get-session')
      expect(await session.json()).toMatchObject({
        session: { id: currentSessionId },
      })
      await linkPage.close()
    })

    await onboardLinkFixture(currentPage, 'signinfixture', next)
    const cookies = await current.cookies()

    await test.step('reopen the used link after onboarding', async () => {
      const linkPage = await current.newPage()
      const headers = await watchVerifications(linkPage)
      await linkPage.goto(typedCodeLink)
      await expect(linkPage).toHaveURL(next)
      expect(headers).toEqual([])
      await linkPage.close()
    })

    const cases: {
      name: string
      ip: string
      email?: string
      verification?: 'confirm' | 'automatic'
      requestedElsewhere?: boolean
      change?: 'lookup-failed' | 'signed-out' | 'switched' | 'unavailable' | 'denied'
    }[] = [
      {
        name: 'go on as the same account',
        ip: '10.0.2.2',
      },
      {
        name: 'go on as the same account from a link requested elsewhere',
        ip: '10.0.2.5',
        requestedElsewhere: true,
      },
      {
        name: 'confirm the switch',
        email: switchEmail,
        ip: '10.0.2.3',
        verification: 'confirm',
      },
      {
        name: 'confirm when the session lookup fails',
        ip: '10.0.2.4',
        verification: 'confirm',
        change: 'lookup-failed',
      },
      {
        name: 'automatically redeem a link requested here if the session ends',
        ip: '10.0.2.6',
        verification: 'automatic',
        change: 'signed-out',
      },
      {
        name: 'confirm a link requested elsewhere if the session ends',
        ip: '10.0.2.7',
        verification: 'confirm',
        requestedElsewhere: true,
        change: 'signed-out',
      },
      {
        name: 'confirm if the destination check sees a different account',
        ip: '10.0.2.8',
        verification: 'confirm',
        change: 'switched',
      },
      {
        name: 'retry a temporary destination-check failure without using the code',
        ip: '10.0.2.9',
        change: 'unavailable',
      },
      {
        name: 'return to the email form if the destination rejects the account',
        ip: '10.0.2.10',
        change: 'denied',
      },
    ]
    for (const {
      name,
      ip,
      email = currentEmail,
      verification,
      requestedElsewhere,
      change,
    } of cases) {
      await test.step(name, async () => {
        const requester = await browser.newContext({
          baseURL,
          reducedMotion: 'reduce',
          extraHTTPHeaders: { 'cf-connecting-ip': ip },
        })
        try {
          const requestPage = await requester.newPage()
          const seen = codesSentTo(email)
          await requestCodeFromPage(requestPage, email, next)
          const link = await nextLink(email, seen)
          // Forgets the request, as if another browser had made it.
          if (requestedElsewhere) await requestPage.evaluate(() => localStorage.clear())
          await requestPage.close()
          await requester.addCookies(cookies)

          const linkPage = await requester.newPage()
          if (change === 'lookup-failed')
            await linkPage.route(getSession, (route) => route.fulfill({ status: 503 }))
          if (change === 'signed-out') {
            await linkPage.route(
              getSession,
              async (route) => {
                const response = await route.fetch()
                await requester.clearCookies({ name: /session_token$/ })
                await route.fulfill({ response })
              },
              { times: 1 }
            )
          }
          if (change === 'switched') {
            await linkPage.route(
              me,
              (route) =>
                route.fulfill({
                  json: { id: 'different-user' },
                }),
              { times: 1 }
            )
          }
          if (change === 'unavailable') {
            await linkPage.route(
              me,
              (route) =>
                route.fulfill({
                  status: 503,
                  json: { message: 'Membership check unavailable' },
                }),
              { times: 1 }
            )
          }
          if (change === 'denied') {
            await linkPage.route(
              me,
              (route) =>
                route.fulfill({
                  status: 403,
                  json: { message: "You've been deactivated" },
                }),
              { times: 1 }
            )
          }

          const headers = await watchVerifications(linkPage)
          await linkPage.goto(link)
          if (change === 'denied') {
            await expect(linkPage.getByText("You've been deactivated")).toBeVisible()
            await expect(linkPage.getByLabel('Email')).toHaveValue(email)
            expect(headers).toEqual([])
            return
          }
          if (change === 'unavailable') {
            await expect(linkPage.getByText('Membership check unavailable')).toBeVisible()
            expect(headers).toEqual([])
            await linkPage.getByRole('button', { name: 'Continue', exact: true }).click()
          }
          if (verification === 'confirm') {
            const button = linkPage.getByRole('button', {
              name: `Sign in as ${email}`,
            })
            await expect(button).toBeVisible()
            expect(headers).toEqual([])
            await button.click()
          }
          await expect(linkPage).toHaveURL(email === switchEmail ? onboarding : next)
          const expectedHeaders = { confirm: [undefined], automatic: ['1'] }
          expect(headers).toEqual(verification ? expectedHeaders[verification] : [])
          const response = await linkPage.request.get('/api/auth/get-session')
          const session = await response.json()
          expect(session).toMatchObject({ user: { email } })
          if (!verification) expect(session.session.id).toBe(currentSessionId)
          if (email === switchEmail) await onboardLinkFixture(linkPage, 'switchfixture', next)
        } finally {
          await requester.close()
        }
      })
    }
  } finally {
    await current.close()
  }
})
