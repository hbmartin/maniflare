import { expect, test } from '@playwright/test'

import { expectPageIdle } from './idle'

test('the idle check rejects a main-frame navigation after the marker appears', async ({
  page,
}) => {
  const path = '/idle-test'
  const marker = '<h1>Page marker</h1>'
  await page.route('**/idle-test*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: new URL(route.request().url()).search
        ? marker
        : marker +
          '<script>setTimeout(() => location.assign("?redirected"), 1000)</script>',
    })
  )
  await expect(
    expectPageIdle(
      page,
      path,
      page.getByRole('heading', { name: 'Page marker' })
    )
  ).rejects.toThrow('stayed on the page')
})
