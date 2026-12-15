import { expect, test } from '@playwright/test'

import { join, signIn } from './ui-members'

// Admin → Analytics reads Workers Analytics Engine through the Analytics SQL
// binding, which local Wrangler doesn't have: the page says so, and still
// offers its periods and the one-member view.

test('Admin → Analytics explains it is unavailable locally', async ({ page }) => {
  await signIn(page, 'analytics')
  const { id } = await join(page, 'analytics')

  await page.goto('/admin')
  await page.getByRole('link', { name: /^Analytics/ }).click()
  await expect(page).toHaveURL(/\/admin\/analytics$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('ANALYTICS_SQL')
  await expect(page.getByRole('link', { name: 'Open Web Analytics in Cloudflare' })).toBeVisible()

  const week = page.waitForRequest(
    (request) =>
      new URL(request.url()).pathname === '/api/admin-analytics' &&
      new URL(request.url()).searchParams.get('period') === 'week'
  )
  await page.getByRole('radio', { name: 'Last week' }).click()
  await week
  await expect(page.getByRole('radio', { name: 'Last week' })).toBeChecked()

  await page.goto(`/admin/analytics?user=${id}`)
  await expect(page.getByText('Showing one member')).toContainText('@ui_analytics')
  await page.getByRole('link', { name: 'Show everyone' }).click()
  await expect(page).toHaveURL(/\/admin\/analytics$/)
})
