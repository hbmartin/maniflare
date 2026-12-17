import { expect, type Page } from '@playwright/test'

// The avatar menu: at the foot of the sidebar on desktop, in Home's header on
// phones. It loads after the page, so this waits for its button.
export async function openAvatarMenu(page: Page) {
  await page.locator('button[data-avatar-menu]:visible').click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  return menu
}
