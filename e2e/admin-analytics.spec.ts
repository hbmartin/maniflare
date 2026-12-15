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

test('Admin Analytics waits for a fresh report after returning to a period', async ({ page }) => {
  await signIn(page, 'analytics-refresh')
  await join(page, 'analytics-refresh')

  let dayRequests = 0
  let releaseWeek = () => {}
  let releaseDay = () => {}
  const holdWeek = new Promise<void>((resolve) => (releaseWeek = resolve))
  const holdDay = new Promise<void>((resolve) => (releaseDay = resolve))
  const adminAnalytics = /\/api\/admin-analytics\?/
  await page.route(adminAnalytics, async (route) => {
    const week = new URL(route.request().url()).searchParams.get('period') === 'week'
    const period = week ? 'week' : 'day'
    const name = week
      ? 'Week result'
      : ++dayRequests === 1
        ? 'First day result'
        : 'Fresh day result'
    if (week) await holdWeek
    else if (dayRequests > 1) await holdDay
    const report = {
      available: true,
      period,
      sampled: false,
      activity: [],
      events: [{ name, count: 1, members: 1 }],
      api: [],
      pages: [],
      jobs: [{ name: 'busy-job', runs: 0, failed: 0, deferred: 0, busy: 2, p95Ms: null }],
      emails: [],
      realtime: {
        connects: 0,
        refused: 0,
        closes: 0,
        subscribes: 0,
        broadcasts: 0,
        framesSent: 0,
        peakSockets: 0,
      },
    }
    await route.fulfill({ json: report })
  })

  try {
    await page.goto('/admin/analytics')
    await expect(page.getByText('First day result')).toBeVisible()
    const weekStarted = page.waitForRequest(
      (request) =>
        adminAnalytics.test(request.url()) &&
        new URL(request.url()).searchParams.get('period') === 'week'
    )
    await page.getByRole('radio', { name: 'Last week' }).click()
    await weekStarted
    await page.getByRole('radio', { name: 'Last day' }).click()
    await expect.poll(() => dayRequests).toBe(2)
    await expect(page.getByText('First day result')).toHaveCount(0)

    releaseWeek()
    releaseDay()
    await expect(page.getByText('Fresh day result')).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Attempts' })).toBeVisible()
    await expect(
      page
        .getByRole('row', { name: /busy-job/ })
        .getByRole('cell')
        .last()
    ).toHaveText('–')
    await expect(page.getByText('Week result')).toHaveCount(0)
  } finally {
    releaseWeek()
    releaseDay()
  }
})
