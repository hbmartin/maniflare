import { expect, test, type Page } from '@playwright/test'

import { codesSentTo, nextCode } from './codes'

// Stage 5, Admin: one Member page, Transactions by Member, kind and date,
// a Danger zone that asks first, and Admin pages no one else can open.

// Each visitor signs in from an address of its own (Stage 5 L's range), so
// none runs into another's sign-in rate limit.
const visitors = {
  admin: '10.0.14.1',
  'admin-member': '10.0.14.2',
  'admin-danger': '10.0.14.3',
}

async function member(page: Page, fixture: keyof typeof visitors) {
  const email = `ui-${fixture}@e2e.test`
  const headers = { 'cf-connecting-ip': visitors[fixture] }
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
  const username = 'ui_' + fixture.replaceAll('-', '_')
  const joined = await page.request.post('/api/createuser', { data: { username } })
  expect(joined.ok(), await joined.text()).toBe(true)
  const { user } = await joined.json()
  return { id: user.id as string, username }
}

const ADMIN_PAGES = [
  '/admin',
  '/admin/members',
  '/admin/txns',
  '/admin/invitations',
  '/admin/manalinks',
  '/admin/jobs',
  '/admin/stats',
  '/admin/analytics',
  '/styles',
]

test('an Admin manages a Member from one page', async ({ page, browser, baseURL }) => {
  await member(page, 'admin')
  const invited = await page.request.post('/api/admin-create-invitation', {
    data: { email: 'ui-admin-member@e2e.test', startingMana: 500, send: false },
  })
  expect(invited.ok(), await invited.text()).toBe(true)
  const memberPage = await browser.newPage({ baseURL })
  const target = await member(memberPage, 'admin-member')

  await test.step('a Member who isn’t an Admin can’t open the Admin pages', async () => {
    for (const path of [...ADMIN_PAGES, `/admin/members/${target.id}`]) {
      const response = await memberPage.request.get(path, { maxRedirects: 0 })
      expect(response.status(), path).toBe(404)
    }
    await memberPage.close()
  })

  await test.step('the old addresses lead to the Member page', async () => {
    const old = await page.request.get(`/admin/user-info?userId=${target.id}`, {
      maxRedirects: 0,
    })
    expect(old.status()).toBe(308)
    expect(new URL(old.headers().location, baseURL).pathname).toBe(`/admin/members/${target.id}`)
    const edit = await page.request.get('/admin/update-user', { maxRedirects: 0 })
    expect(new URL(edit.headers().location, baseURL).pathname).toBe('/admin/members')
  })

  await test.step('an Admin finds the Member once, and edits their role there', async () => {
    await page.goto('/admin')
    await page.getByRole('link', { name: /^Members\s*Find a member/ }).click()
    await expect(page).toHaveURL('/admin/members')
    await expect(page.getByRole('heading', { level: 1, name: 'Members' })).toBeVisible()
    await expect(page).toHaveTitle(/^Members · /)
    const breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' })
    await expect(breadcrumb.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin')

    await page.getByLabel('Find a member').fill('ui_admin_mem')
    await page.getByRole('link', { name: /^ui_admin_member/ }).click()
    await expect(page).toHaveURL(`/admin/members/${target.id}`)
    await expect(page.getByRole('heading', { level: 1, name: 'ui_admin_member' })).toBeVisible()
    await expect(breadcrumb.getByRole('link', { name: 'Members' })).toBeVisible()
    // Details, Balance, Invitation and role, on the one page.
    await expect(page.getByText('ui-admin-member@e2e.test').first()).toBeVisible()
    await expect(page.getByText('Ṁ500', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('Invited by')).toBeVisible()
    await expect(
      page.getByRole('main').getByRole('link', { name: 'ui_admin', exact: true })
    ).toBeVisible()

    const role = page.getByRole('radiogroup', { name: 'Role' })
    await expect(role.getByRole('radio', { name: 'None' })).toBeChecked()
    await role.getByRole('radio', { name: 'Mod' }).click()
    await expect(page.getByRole('status').filter({ hasText: 'is now a Mod' })).toBeVisible()
    await page.reload()
    await expect(
      page.getByRole('radiogroup', { name: 'Role' }).getByRole('radio', { name: 'Mod' })
    ).toBeChecked()
  })

  await test.step('mana granted there shows in the Balance and Transactions', async () => {
    await page.getByLabel('Grant mana').fill('25')
    await page.getByLabel('Message (optional)').fill('For the bug report')
    await page.getByRole('button', { name: 'Grant', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'Granted Ṁ25' })).toBeVisible()
    await expect(page.getByText('Ṁ525', { exact: true })).toBeVisible()

    await page.getByRole('link', { name: 'Transactions', exact: true }).click()
    await expect(page).toHaveURL(`/admin/txns?member=${target.id}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
    const rows = page.getByRole('row')
    await expect(rows.filter({ hasText: 'Mana grant' })).toContainText('For the bug report')
    await expect(rows.filter({ hasText: 'Mana grant' })).toContainText('+Ṁ25')
    await expect(rows.filter({ hasText: 'Starting mana' })).toContainText('+Ṁ500')
    await expect(page.getByRole('columnheader').last()).toHaveText('ID')
  })

  await test.step('Transactions filter by kind and date', async () => {
    await page.getByLabel('Kind', { exact: true }).selectOption({ label: 'Mana grant' })
    await expect(page).toHaveURL(/kind=ADMIN_REWARD/)
    await expect(page.getByRole('row').filter({ hasText: 'Mana grant' })).toHaveCount(1)
    await expect(page.getByRole('row').filter({ hasText: 'Starting mana' })).toHaveCount(0)

    // Tomorrow, anywhere: nothing has happened yet.
    const tomorrow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)
    await page.getByLabel('From', { exact: true }).fill(tomorrow)
    await expect(page).toHaveURL(new RegExp(`from=${tomorrow}`))
    await expect(page.getByText('No transactions match these filters')).toBeVisible()

    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(page).toHaveURL('/admin/txns')
    await expect(page.getByLabel('Member', { exact: true })).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: 'ui_admin_member' }).first()).toBeVisible()
  })

  await test.step('Deactivation asks first, at the bottom of the page', async () => {
    await page.goto(`/admin/members/${target.id}`)
    const zone = page.getByRole('region', { name: 'Danger zone' })
    await zone.getByRole('button', { name: 'Deactivate' }).click()
    const dialog = page.getByRole('dialog', { name: 'Deactivate ui_admin_member?' })
    await expect(dialog.getByRole('heading', { name: 'Deactivate ui_admin_member?' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('Active', { exact: true })).toBeVisible()

    await zone.getByRole('button', { name: 'Deactivate' }).click()
    await dialog.getByRole('button', { name: 'Deactivate' }).click()
    await expect(zone.getByRole('status')).toHaveText('Deactivated.')
    await expect(zone.getByRole('button', { name: 'Reactivate' })).toBeVisible()

    await zone.getByRole('button', { name: 'Reactivate' }).click()
    await page
      .getByRole('dialog', { name: 'Reactivate ui_admin_member?' })
      .getByRole('button', { name: 'Reactivate' })
      .click()
    await expect(zone.getByRole('status')).toHaveText('Reactivated.')
    await expect(zone.getByRole('button', { name: 'Deactivate' })).toBeVisible()
  })
})

test('the club-wide actions sit in a Danger zone and ask first', async ({ page }) => {
  await member(page, 'admin-danger')
  await page.goto('/admin')
  await expect(page.getByRole('heading', { level: 1, name: 'Admin' })).toBeVisible()
  // Each card says what it's for in a line.
  for (const name of ['Members', 'Transactions', 'Scheduled jobs', 'Design system'])
    await expect(page.getByRole('link', { name: new RegExp(`^${name}\\s*[A-Z]`) })).toBeVisible()

  const zone = page.getByRole('region', { name: 'Danger zone' })
  await expect(zone).toBeVisible()
  await expect(zone.getByText('Betting: on')).toBeVisible()

  await zone.getByRole('button', { name: 'Turn off betting' }).click()
  const dialog = page.getByRole('dialog', { name: 'Turn off betting for the whole club?' })
  await expect(dialog.getByRole('heading')).toHaveText('Turn off betting for the whole club?')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(zone.getByText('Betting: on')).toBeVisible()
  const status = await page.request.get('/api/get-system-trading-status')
  expect(await status.json()).toEqual({ MANA: true, LOAN: true })

  await zone.getByRole('button', { name: 'Refresh all clients' }).click()
  const refresh = page.getByRole('dialog', { name: 'Reload the app for everyone connected?' })
  await expect(refresh.getByRole('heading')).toHaveText('Reload the app for everyone connected?')
  await refresh.getByRole('button', { name: 'Cancel' }).click()
  await expect(refresh).toHaveCount(0)

  await test.step('the design system is an Admin page, without the in-joke', async () => {
    await page.getByRole('link', { name: /^Design system/ }).click()
    await expect(page).toHaveURL('/styles')
    await expect(page.getByRole('heading', { level: 1, name: 'Design system' })).toBeVisible()
    await expect(
      page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Admin' })
    ).toBeVisible()
    await expect(page.getByText(/Inga|one more prop/)).toHaveCount(0)
  })
})
