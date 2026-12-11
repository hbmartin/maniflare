import { expect, test, type Page } from '@playwright/test'

import { codesSentTo, nextCode, nextLink } from './codes'

// The instance end to end: the Operator signs in with a logged code and
// onboards, invites a member, and creates a market; the member opens the
// market, signs in with the email's link, onboards and bets; the Operator's
// open page shows the bet live.

const OPERATOR = 'operator@e2e.test'
const MEMBER = 'member@e2e.test'

// Typing before React hydrates the page is lost when it does, so a field is
// filled until the form's button takes it.
async function fillUntilEnabled(
  page: Page,
  label: string,
  value: string,
  button: string
) {
  await expect(async () => {
    await page.getByLabel(label).fill(value)
    await expect(page.getByRole('button', { name: button })).toBeEnabled({
      timeout: 1000,
    })
  }).toPass({ timeout: 15_000 })
}

async function signIn(page: Page, email: string) {
  await page.goto('/')
  await expect(page).toHaveURL(/\/sign-in/)
  const seen = codesSentTo(email)
  await fillUntilEnabled(page, 'Email', email, 'Email me a code')
  await page.getByRole('button', { name: 'Email me a code' }).click()
  await fillUntilEnabled(page, 'Code', await nextCode(email, seen), 'Sign in')
  await page.getByRole('button', { name: 'Sign in' }).click()
}

async function onboard(page: Page, username: string) {
  await expect(page).toHaveURL(/\/onboarding/)
  await fillUntilEnabled(page, 'Username', username, 'Join')
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page).toHaveURL(/\/home/)
}

test('sign in, invite, create a market, bet, and see it live', async ({
  browser,
  request,
}) => {
  // Any uncaught error in either page fails the test.
  const pageErrors: string[] = []
  const open = async () => {
    const page = await (await browser.newContext()).newPage()
    page.on('pageerror', (error) => pageErrors.push(error.message))
    return page
  }

  const operator = await open()
  const sockets: string[] = []
  operator.on('websocket', (socket) => sockets.push(socket.url()))
  await signIn(operator, OPERATOR)
  await expect(operator).toHaveURL(/\/onboarding/)
  await expect(operator.getByLabel('Username')).toBeVisible()
  expect(sockets).toEqual([])
  await onboard(operator, 'operator')

  await test.step('keeps home search loaded when the signed-in User arrives', async () => {
    let finishLoadingUser!: () => void
    const waitForSearch = new Promise<void>((resolve) => {
      finishLoadingUser = resolve
    })
    const privateUserRequest = (url: URL) =>
      url.pathname === '/api/v0/me/private'
    await operator.route(privateUserRequest, async (route) => {
      await waitForSearch
      await route.continue()
    })
    try {
      await operator.evaluate(() => localStorage.clear())
      await operator.reload()
      const anonymousResults = operator.locator(
        '#browse-anonymous-search-results'
      )
      await expect(
        anonymousResults.getByText('No questions yet.')
      ).toBeVisible()
      const signedInSearch = operator.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === '/api/search-markets-full' &&
          response.ok(),
        { timeout: 10_000 }
      )
      finishLoadingUser()
      await signedInSearch
      const signedInResults = operator.locator(
        '[id^="browse-"][id$="-search-results"]:not([id^="browse-anonymous-"])'
      )
      await expect(signedInResults.getByText('No questions yet.')).toBeVisible()
    } finally {
      finishLoadingUser()
      await operator.unroute(privateUserRequest)
    }
  })

  // An API key made in Settings works for scripts until it is deleted.
  await operator.goto('/operator?tab=account%20settings')
  await operator.getByLabel('Name for a new API key').fill('e2e')
  await operator.getByRole('button', { name: 'Make a key' }).click()
  const key = await operator
    .getByLabel('New API key', { exact: true })
    .inputValue()
  expect(key).toMatch(/^mf_/)
  await operator.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
    document.queryCommandSupported = (command) => command === 'copy'
    document.execCommand = (command) => command === 'copy'
  })
  await operator.getByRole('button', { name: 'Copy API key' }).click()
  await expect(operator.getByText('Copied to clipboard')).toBeVisible()

  await operator.evaluate(() => {
    document.execCommand = () => {
      throw new Error('Clipboard denied')
    }
  })
  operator.once('dialog', async (dialog) => {
    await dialog.accept(dialog.defaultValue())
  })
  await operator.getByRole('button', { name: 'Copy API key' }).click()
  await expect(
    operator.getByText(
      'Clipboard unavailable. Select the key to copy it manually.'
    )
  ).toBeVisible()
  await expect(operator.getByLabel('New API key', { exact: true })).toHaveValue(
    key
  )
  const asKey = () =>
    request.get('/api/v0/me', { headers: { authorization: `Key ${key}` } })
  expect((await (await asKey()).json()).username).toBe('operator')
  await operator.getByRole('button', { name: 'Done' }).click()
  await operator.getByRole('button', { name: 'Delete the key e2e' }).click()
  await operator.getByRole('button', { name: 'Delete key' }).click()
  await expect(
    operator.getByRole('button', { name: 'Delete the key e2e' })
  ).toBeHidden()
  expect((await asKey()).status()).toBe(401)

  // Invite the member.
  await operator.goto('/admin/invitations')
  await test.step('invitation controls fit at desktop and mobile widths', async () => {
    const originalViewport = operator.viewportSize()
    if (!originalViewport) throw new Error('Expected the configured viewport')
    const form = operator.locator('form').filter({
      has: operator.getByLabel('Email', { exact: true }),
    })

    try {
      for (const { viewport, stacked } of [
        { viewport: { width: 1399, height: 1052 }, stacked: false },
        { viewport: { width: 390, height: 844 }, stacked: true },
      ]) {
        await operator.setViewportSize(viewport)
        await expect(form).toBeVisible()
        const { left, right, controls } = await form.evaluate((form) => {
          const { left, right } = form.getBoundingClientRect()
          const controls = Array.from(
            form.querySelectorAll('input, select, button[type="submit"]'),
            (element) => {
              const { left, right, top, bottom } =
                element.getBoundingClientRect()
              return { left, right, top, bottom }
            }
          )
          return { left, right, controls }
        })

        expect(controls).toHaveLength(4)
        for (const [index, control] of controls.entries()) {
          expect(control.left).toBeGreaterThanOrEqual(left)
          expect(control.right).toBeLessThanOrEqual(
            Math.min(right, viewport.width)
          )
          const previous = controls[index - 1]
          if (!previous) continue
          if (stacked) {
            expect(control.top).toBeGreaterThanOrEqual(previous.bottom)
          } else {
            expect(control.left).toBeGreaterThanOrEqual(previous.right)
            expect(control.top).toBeCloseTo(previous.top, 0)
          }
        }
      }
    } finally {
      await operator.setViewportSize(originalViewport)
    }
  })
  await fillUntilEnabled(operator, 'Email', MEMBER, 'Invite')
  await operator.getByRole('button', { name: 'Invite' }).click()
  await expect(
    operator.getByText(
      'Invitation created. The email was written to Workers Logs.'
    )
  ).toBeVisible()
  await operator.getByRole('button', { name: 'Re-send' }).click()
  await expect(
    operator.getByText('Invitation email written to Workers Logs.')
  ).toBeVisible()

  // A market, made through the API as the signed-in Operator.
  const created = await operator.evaluate(async () => {
    const response = await fetch('/api/v0/market', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        question: 'Will the end-to-end test pass?',
        outcomeType: 'BINARY',
        initialProb: 50,
        liquidityTier: 1000,
        descriptionJson: JSON.stringify({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: 'Open the leaderboard',
                  marks: [
                    { type: 'spoiler' },
                    { type: 'link', attrs: { href: '/leaderboards' } },
                  ],
                },
              ],
            },
          ],
        }),
      }),
    })
    return { status: response.status, body: await response.json() }
  })
  expect(created.status, JSON.stringify(created.body)).toBe(200)
  const marketPath = new URL(created.body.url, 'http://x').pathname
  await operator.goto(marketPath)
  await expect(
    operator.getByText('Will the end-to-end test pass?').first()
  ).toBeVisible()

  // The member opens the market, signs in with the email's link, joins,
  // lands back on the market and bets.
  const member = await open()
  await member.goto(marketPath)
  await expect(member).toHaveURL(/\/sign-in\?next=/)
  const seen = codesSentTo(MEMBER)
  await fillUntilEnabled(member, 'Email', MEMBER, 'Email me a code')
  await member.getByRole('button', { name: 'Email me a code' }).click()
  const link = await nextLink(MEMBER, seen)
  expect(new URL(link).search).toBe('')
  await member.goto(link)
  await expect(member).toHaveURL(/\/onboarding\?next=/)
  await fillUntilEnabled(member, 'Username', 'invite', 'Join')
  await member.getByRole('button', { name: 'Join' }).click()
  await expect(member).toHaveURL((url) => url.pathname === marketPath)

  // The link works once; opened again, it asks for a new code.
  const stale = await open()
  await stale.goto(link)
  await expect(stale.getByText("That sign-in link didn't work.")).toBeVisible()
  await expect(stale.getByLabel('Email')).toHaveValue(MEMBER)
  expect(new URL(stale.url()).hash).toBe('')

  await member.getByRole('button', { name: 'Bet YES' }).click()
  await member.getByRole('textbox', { name: 'Bet amount' }).fill('100')
  await member.getByRole('button', { name: /^Buy YES to win/ }).click()

  // The Operator's page, open all along, shows the price the bet moved.
  await expect(operator.getByText(/^(5[1-9]|[6-9]\d)%$/).first()).toBeVisible()

  const spoiler = operator.getByRole('button', { name: 'Show spoiler' })
  await spoiler.focus()
  await operator.keyboard.press('Enter')
  const spoilerLink = operator.getByRole('link', {
    name: 'Open the leaderboard',
  })
  await spoilerLink.focus()
  await operator.keyboard.press('Enter')
  await expect(operator).toHaveURL(/\/leaderboards$/)

  const secondAdmin = await open()
  await checkInvitationPolicy(operator, secondAdmin, member)
  expect(pageErrors).toEqual([])
})

// A session cookie the API no longer accepts (revoked, its User
// deactivated, the auth secret rotated) gets through the Worker's page gate,
// which only sees that there is one. The page clears it and goes to sign-in,
// rather than going round between / and /home.
test('a session that has ended goes to sign-in, cleared', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext()
  await context.addCookies([
    { name: 'maniflare.session_token', value: 'ended.session', url: baseURL! },
  ])
  const page = await context.newPage()
  await page.goto('/home')
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fhome$/)
  const cookies = await context.cookies()
  expect(cookies.map((c) => c.name)).not.toContain('maniflare.session_token')
})

test('pages carry the security headers', async ({ request }) => {
  const res = await request.get('/sign-in')
  expect(res.ok()).toBe(true)
  const headers = res.headers()
  expect(headers['content-security-policy']).toBe("frame-ancestors 'self'")
  expect(headers['x-content-type-options']).toBe('nosniff')
  expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin')
  expect(headers['strict-transport-security']).toBe('max-age=31536000')
})

async function checkInvitationPolicy(operator: Page, admin: Page, user: Page) {
  const adminEmail = 'policy-admin@e2e.test'
  const nomineeEmail = 'policy-nominee@e2e.test'
  const response = await operator.request.post('/api/admin-create-invitation', {
    data: { email: adminEmail, role: 'admin', send: false },
  })
  expect(response.ok(), await response.text()).toBe(true)
  await signIn(admin, adminEmail)
  await onboard(admin, 'policy_admin')

  const updatePolicy = async (by: Page, policy: string) => {
    const response = await by.request.post(
      '/api/admin-update-invitation-settings',
      {
        data: { policy },
      }
    )
    expect(response.ok(), await response.text()).toBe(true)
  }

  await test.step('saving Mana keeps another Admin’s policy change', async () => {
    await updatePolicy(operator, 'users')
    await operator.goto('/admin/invitations')
    await expect(operator.getByLabel('Who can invite')).toHaveValue('users')
    await operator.getByLabel('Their starting mana').fill('12.345')
    await updatePolicy(admin, 'admins')
    await operator.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(operator.getByRole('status').getByText('Saved.')).toBeVisible()
    const settings = await admin.request.get('/api/get-invitation-settings')
    expect(await settings.json()).toEqual({
      policy: 'admins',
      startingMana: 12.345,
    })
  })

  await test.step('a stale Nominate button asks the user to review the new action', async () => {
    await updatePolicy(admin, 'approval')
    await user.goto('/me/invitations')
    await expect(user.getByText(/12\.345/)).toBeVisible()
    await fillUntilEnabled(user, 'Email', nomineeEmail, 'Nominate')
    await updatePolicy(admin, 'users')
    await user.getByRole('button', { name: 'Nominate', exact: true }).click()
    await expect(
      user.getByRole('status').getByText(/Invitation permissions changed/)
    ).toBeVisible()
    await expect(
      user.getByRole('button', { name: 'Invite', exact: true })
    ).toBeEnabled()
    await expect(user.getByLabel('Email')).toHaveValue(nomineeEmail)
    const mine = await user.request.get('/api/my-invitations')
    expect(await mine.json()).toMatchObject({
      invitations: [],
      nominations: [],
    })
  })

  await test.step('following a notification opens the refreshed nomination queue', async () => {
    await updatePolicy(admin, 'approval')
    await operator.goto('/admin/invitations')
    await expect(operator.getByText('No nominations yet.')).toBeVisible()
    await operator
      .getByRole('navigation', { name: 'Sidebar' })
      .getByRole('link', { name: /Notifications$/ })
      .click()
    await expect(operator).toHaveURL(/\/notifications/)
    await user.reload()
    await fillUntilEnabled(user, 'Email', nomineeEmail, 'Nominate')
    await user.getByRole('button', { name: 'Nominate', exact: true }).click()
    await expect(user.getByText(/An Admin will decide/)).toBeVisible()
    await expect(
      operator.getByText(nomineeEmail, { exact: true })
    ).toBeVisible()
    await operator
      .getByRole('link', { name: 'Open notification' })
      .and(operator.locator('a[href="/admin/invitations"]'))
      .click()
    await expect(operator).toHaveURL(/\/admin\/invitations/)
    await expect(
      operator.getByText(nomineeEmail, { exact: true })
    ).toBeVisible()
    await expect(
      operator.getByRole('button', { name: 'Approve' })
    ).toBeEnabled()
  })

  await test.step('the legacy profile and existing nomination have separate destinations', async () => {
    await updatePolicy(admin, 'admins')
    await user.goto('/invite')
    await expect(
      user.getByText('@invite', { exact: true }).first()
    ).toBeVisible()
    await user
      .getByRole('navigation', { name: 'Sidebar' })
      .getByRole('link', { name: 'Invites', exact: true })
      .click()
    await expect(user).toHaveURL(/\/me\/invitations/)
    await expect(user.getByText(nomineeEmail, { exact: true })).toBeVisible()
    await expect(user.getByRole('button', { name: 'Withdraw' })).toBeEnabled()
  })

  await test.step('a User can revoke a pending Invitation after policy blocks Re-send', async () => {
    await updatePolicy(admin, 'users')
    const response = await user.request.post('/api/create-invitation', {
      data: { email: 'policy-resend@e2e.test', expectedMode: 'direct' },
    })
    expect(response.ok(), await response.text()).toBe(true)
    await user.reload()
    const resend = user.getByRole('button', { name: 'Re-send', exact: true })
    const revoke = user.getByRole('button', { name: 'Revoke', exact: true })
    await expect(resend).toBeEnabled()

    await updatePolicy(admin, 'admins')
    await user.reload()
    await expect(resend).toBeHidden()
    await expect(revoke).toBeEnabled()
    await revoke.click()
    await expect(user.getByText('revoked', { exact: true })).toBeVisible()
  })
}
