import { expect, type Page } from '@playwright/test'

// Both navigation layouts expose the same secondary destinations.
export async function openMoreMenu(page: Page) {
  await page
    .getByRole('navigation', { name: /^(Sidebar|Bottom navigation)$/ })
    .getByRole('button', { name: 'More', exact: true })
    .click()
  const menu = page.getByRole('dialog', { name: 'More menu' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('heading', { name: 'More menu' })).toBeVisible()
  return menu
}
