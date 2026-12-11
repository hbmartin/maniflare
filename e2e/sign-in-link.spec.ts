import { expect, test, type Page } from '@playwright/test'

const EMAIL = 'member@example.test'
const CODE = '654321'
const NEXT = '/member/example?tab=bets'
const SEND_CODE = '**/api/auth/email-otp/send-verification-otp*'
const VERIFY_CODE = '**/api/auth/sign-in/email-otp'
const me = (url: URL) => url.pathname === '/api/v0/me'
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

/** Asks for a code on the sign-in page, as a visitor who isn't signed in. */
async function requestCode(page: Page) {
  await page.route(me, (route) => route.fulfill({ status: 401, json: {} }))
  await page.route(SEND_CODE, (route) =>
    route.fulfill({ json: { success: true } })
  )
  await page.goto('/sign-in')
  const send = page.getByRole('button', { name: 'Email me a code' })
  await expect(async () => {
    await page.getByLabel('Email').fill(EMAIL)
    await expect(send).toBeEnabled({ timeout: 1000 })
  }).toPass()
  const sent = page.waitForRequest(SEND_CODE)
  await send.click()
  const requestId = (await sent).headers()['x-maniflare-sign-in-request']
  expect(requestId).toMatch(/^[a-f0-9]{32}$/)
  await expect(page.getByLabel('Code')).toBeVisible()
  return requestId
}

test('redeems a link opened in the tab that requested it', async ({ page }) => {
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
  expect((await verification).headers()['x-maniflare-automatic-sign-in']).toBe(
    '1'
  )
  const confirm = page.getByRole('button', { name: `Sign in as ${EMAIL}` })
  await expect(confirm).toBeVisible()
  await expectScrubbed(page)
  const confirmed = page.waitForRequest(VERIFY_CODE)
  await confirm.click()
  expect(
    (await confirmed).headers()['x-maniflare-automatic-sign-in']
  ).toBeUndefined()
  await expect(page.getByText("That sign-in link didn't work.")).toBeVisible()
})

// Too many requests, or the API or network failing, leaves the code unused:
// the link stays on the page to try again, and only a code the API turns
// down sends the visitor back to the email form.
test('keeps the link when signing in fails for another reason', async ({
  page,
}) => {
  const answers = [
    {
      status: 429,
      json: { message: 'Too many requests. Please try again later.' },
    },
    { status: 503, json: { message: 'The service is unavailable' } },
    { status: 400, json: EXPIRED },
  ]
  let verifications = 0
  await page.route(VERIFY_CODE, (route) =>
    route.fulfill(answers[verifications++])
  )
  const requestId = await requestCode(page)

  await page.goto(signInLink(requestId))
  const confirm = page.getByRole('button', { name: `Sign in as ${EMAIL}` })
  await expect(
    page.getByText('Too many requests. Please try again later.')
  ).toBeVisible()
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
})

test('confirms an unbound link and preserves next on a replacement request', async ({
  page,
}) => {
  let verifications = 0
  await page.route(VERIFY_CODE, (route) => {
    verifications++
    return route.fulfill({ status: 400, json: EXPIRED })
  })
  await page.route(SEND_CODE, (route) =>
    route.fulfill({ json: { success: true } })
  )
  await page.goto(signInLink('0123456789abcdef0123456789abcdef'))
  const confirm = page.getByRole('button', { name: `Sign in as ${EMAIL}` })
  await expect(confirm).toBeVisible()
  await expectScrubbed(page)
  expect(verifications).toBe(0)

  const verification = page.waitForRequest(VERIFY_CODE)
  await confirm.click()
  expect(
    (await verification).headers()['x-maniflare-automatic-sign-in']
  ).toBeUndefined()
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
  await page.addInitScript(() => {
    if (location.pathname === '/sign-in') {
      localStorage.setItem('CACHED_USER_KEY_V2', 'previous profile')
      localStorage.setItem('a preference', 'kept')
    }
  })
  await page.goto(signInLink())
  const verification = page.waitForRequest(VERIFY_CODE)
  await page.getByRole('button', { name: `Sign in as ${EMAIL}` }).click()
  try {
    await verification
    await expect(page.getByRole('status')).toHaveText(
      `Signing you in as ${EMAIL}…`
    )
    await expect(page).toHaveURL(/\/sign-in$/)
  } finally {
    finishVerification()
  }
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === '/onboarding' && url.searchParams.get('next') === NEXT
  )
  expect(
    await page.evaluate(() => localStorage.getItem('CACHED_USER_KEY_V2'))
  ).toBeNull()
  expect(await page.evaluate(() => localStorage.getItem('a preference'))).toBe(
    'kept'
  )
})

// A visitor whose session ended lands here; the last member's cached
// profile (email, blocks, settings) shouldn't stay behind in the browser.
test('forgets the cached profile when no one is signed in', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('CACHED_USER_KEY_V2', 'previous profile')
    localStorage.setItem('a preference', 'kept')
  })
  await page.goto('/sign-in')
  await expect(page.getByLabel('Email')).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('CACHED_USER_KEY_V2')))
    .toBeNull()
  expect(await page.evaluate(() => localStorage.getItem('a preference'))).toBe(
    'kept'
  )
})
