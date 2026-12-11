import { expect, test, type Page } from '@playwright/test'

import { codesSentTo, nextCode, nextLink } from './codes'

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

async function requestCodeFromPage(page: Page, email: string, next?: string) {
  await page.goto(
    next ? '/sign-in?next=' + encodeURIComponent(next) : '/sign-in'
  )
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
  await page.route(SEND_CODE, (route) =>
    route.fulfill({ json: { success: true } })
  )
  const requestId = await requestCodeFromPage(page, EMAIL)
  expect(requestId).toMatch(/^[a-f0-9]{32}$/)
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

// Temporary failures can leave the code usable. A rejected code sends the
// visitor back to the email form.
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

test('retries a bodyless server failure with the same code', async ({
  page,
}) => {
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
    message: 'This account is deactivated',
  },
]) {
  test(`returns to the email form after ${message.toLowerCase()}`, async ({
    page,
  }) => {
    await page.route(VERIFY_CODE, (route) =>
      route.fulfill({ status: 403, json: { code, message } })
    )
    const requestId = await requestCode(page)
    await page.goto(signInLink(requestId))

    await expect(
      page.getByRole('alert').filter({ hasText: message })
    ).toBeVisible()
    await expect(page.getByLabel('Email')).toHaveValue(EMAIL)
    await expect(
      page.getByRole('button', { name: `Sign in as ${EMAIL}` })
    ).toHaveCount(0)
    const replacement = page.waitForRequest(SEND_CODE)
    await page.getByRole('button', { name: 'Email me a code' }).click()
    expect(new URL((await replacement).url()).searchParams.get('next')).toBe(
      NEXT
    )
  })
}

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
    await expect(page.getByRole('status')).toHaveText(
      `Signing you in as ${EMAIL}…`
    )
    await expect(page).toHaveURL(/\/sign-in$/)
    expect(
      await page.evaluate(() => localStorage.getItem('CACHED_USER_KEY_V2'))
    ).toBe('previous profile')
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

async function onboardLinkFixture(page: Page, username: string, next: string) {
  const join = page.getByRole('button', { name: 'Join' })
  await expect(async () => {
    await page.getByLabel('Username').fill(username)
    await expect(join).toBeEnabled({ timeout: 1000 })
  }).toPass()
  await join.click()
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

test('goes on as the same account and confirms an account switch', async ({
  browser,
  baseURL,
}) => {
  const currentEmail = 'sign-in-current@e2e.test'
  const switchEmail = 'sign-in-switch@e2e.test'
  const next = '/home?from=sign-in-link'
  const onboarding = '/onboarding?next=' + encodeURIComponent(next)
  const current = await browser.newContext({
    baseURL,
    extraHTTPHeaders: { 'cf-connecting-ip': '10.0.2.1' },
  })
  try {
    const currentPage = await current.newPage()
    const seen = codesSentTo(currentEmail)
    await requestCodeFromPage(currentPage, currentEmail, next)
    const typedCodeLink = await nextLink(currentEmail, seen)
    await currentPage
      .getByLabel('Code')
      .fill(await nextCode(currentEmail, seen))
    await currentPage
      .getByRole('button', { name: 'Sign in', exact: true })
      .click()
    await expect(currentPage).toHaveURL(onboarding)
    await onboardLinkFixture(currentPage, 'signinfixture', next)
    const cookies = await current.cookies()

    // Typing the code leaves this browser's request behind, and the code is
    // used: the link in the same email still goes on.
    await test.step('go on from the link of a typed code', async () => {
      const linkPage = await current.newPage()
      const headers = await watchVerifications(linkPage)
      await linkPage.goto(typedCodeLink)
      await expect(linkPage).toHaveURL(next)
      expect(headers).toEqual([])
      await linkPage.close()
    })

    const cases = [
      {
        name: 'go on as the same account',
        email: currentEmail,
        ip: '10.0.2.2',
        confirm: false,
      },
      {
        name: 'go on as the same account from a link requested elsewhere',
        email: currentEmail,
        ip: '10.0.2.5',
        confirm: false,
        requestedElsewhere: true,
      },
      {
        name: 'confirm the switch',
        email: switchEmail,
        ip: '10.0.2.3',
        confirm: true,
      },
      {
        name: 'confirm when the session lookup fails',
        email: currentEmail,
        ip: '10.0.2.4',
        confirm: true,
        sessionUnavailable: true,
      },
    ]
    for (const {
      name,
      email,
      ip,
      confirm,
      requestedElsewhere,
      sessionUnavailable,
    } of cases) {
      await test.step(name, async () => {
        const requester = await browser.newContext({
          baseURL,
          extraHTTPHeaders: { 'cf-connecting-ip': ip },
        })
        try {
          const requestPage = await requester.newPage()
          const seen = codesSentTo(email)
          await requestCodeFromPage(requestPage, email, next)
          const link = await nextLink(email, seen)
          // Forgets the request, as if another browser had made it.
          if (requestedElsewhere)
            await requestPage.evaluate(() => localStorage.clear())
          await requestPage.close()
          await requester.addCookies(cookies)

          const linkPage = await requester.newPage()
          if (sessionUnavailable) {
            await linkPage.route(
              (url) => url.pathname === '/api/auth/get-session',
              (route) => route.fulfill({ status: 503 })
            )
          }
          const headers = await watchVerifications(linkPage)
          await linkPage.goto(link)
          if (confirm) {
            const button = linkPage.getByRole('button', {
              name: `Sign in as ${email}`,
            })
            await expect(button).toBeVisible()
            expect(headers).toEqual([])
            await button.click()
          }
          await expect(linkPage).toHaveURL(
            email === switchEmail ? onboarding : next
          )
          // The same account goes on with the session it has.
          expect(headers).toEqual(confirm ? [undefined] : [])
          const session = await linkPage.request.get('/api/auth/get-session')
          expect(await session.json()).toMatchObject({ user: { email } })
          if (email === switchEmail)
            await onboardLinkFixture(linkPage, 'switchfixture', next)
        } finally {
          await requester.close()
        }
      })
    }
  } finally {
    await current.close()
  }
})
