import { expect, test, type Page } from '@playwright/test'

import { signIn } from './ui-members'

/**
 * Opens a page whose scripts wait, as on a slow connection. The server's page
 * is there to type in; React takes over once the returned function is called.
 */
async function openBeforeScripts(page: Page, path: string) {
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/_next/static/**/*.js', async (route) => {
    await released
    await route.continue()
  })
  await page.goto(path, { waitUntil: 'commit' })
  return release
}

test('an email typed before the sign-in page is ready counts', async ({ page }) => {
  const release = await openBeforeScripts(page, '/sign-in')
  const email = page.getByLabel('Email', { exact: true })
  const send = page.getByRole('button', { name: 'Email me a code' })
  await email.fill('early@e2e.test')
  await expect(send).toBeDisabled()
  release()
  await expect(send).toBeEnabled()
  await expect(email).toHaveValue('early@e2e.test')
})

test('a username typed before onboarding is ready can join', async ({ page }) => {
  await signIn(page, 'early-typist')
  const release = await openBeforeScripts(page, '/onboarding')
  const username = page.getByLabel('Username')
  const join = page.getByRole('button', { name: 'Join' })
  await username.fill('ui_early_typist')
  await expect(join).toBeDisabled()
  release()
  await expect(join).toBeEnabled()
  await expect(username).toHaveValue('ui_early_typist')
  await join.click()
  await expect(page).toHaveURL('/welcome')
})
