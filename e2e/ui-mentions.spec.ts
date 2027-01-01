import { expect, test, type Locator, type Page } from '@playwright/test'

import { join, signIn } from './ui-members'

const DAY = 86_400_000

test('a Member mentions another in a comment, an edit and the rules', async ({
  page,
  browser,
  baseURL,
}) => {
  const friendPage = await browser.newPage({ baseURL })
  try {
    await signIn(page, 'mention-author')
    await join(page, 'mention-author')
    await signIn(friendPage, 'mention-friend')
    const friend = await join(friendPage, 'mention-friend')

    const created = await page.request.post('/api/v0/market', {
      data: {
        question: 'Will the ferry run on New Year’s Day?',
        outcomeType: 'BINARY',
        initialProb: 50,
        closeTime: Date.now() + 7 * DAY,
        liquidityTier: 100,
        description: 'Resolves YES if one sailing leaves the quay.',
      },
    })
    expect(created.ok(), await created.text()).toBe(true)
    const market = new URL((await created.json()).url, 'http://localhost').pathname

    const comment = page.getByRole('combobox', { name: 'Comment', exact: true })
    const suggestions = page.getByRole('listbox', { name: 'Members' })
    const suggested = suggestions.getByRole('option', { name: '@' + friend.username, exact: true })
    const link = (within: Page | Locator = page) =>
      within.getByRole('link', { name: '@' + friend.username, exact: true })

    await page.goto(market)
    await page.getByRole('button', { name: 'Write the first comment' }).click()

    await test.step('Enter picks a suggested name, and the posted comment links it', async () => {
      await comment.pressSequentially('Ask @ui_mention_f')
      await expect(suggested).toBeVisible()
      // The list opens where the name is typed, past the words before it, and fits on the screen.
      const box = (await comment.boundingBox())!
      const list = (await suggestions.boundingBox())!
      expect(list.x).toBeGreaterThan(box.x + 30)
      expect(list.x + list.width).toBeLessThanOrEqual(page.viewportSize()!.width)
      await page.keyboard.press('Enter')
      await expect(comment).toHaveValue(`Ask @${friend.username} `)
      await expect(suggestions).toHaveCount(0)
      await comment.pressSequentially('about it')
      await page.keyboard.press('Control+Enter')
      await expect(link()).toHaveAttribute('href', '/' + friend.username)
      // And once the page is read again.
      await page.reload()
      await expect(link()).toHaveAttribute('href', '/' + friend.username)
    })

    await test.step('the box grows with its text, then scrolls', async () => {
      await page.getByRole('button', { name: 'Add a comment' }).click()
      const height = () => comment.evaluate((box) => box.clientHeight)
      const before = await height()
      await comment.fill('One line\n'.repeat(6))
      await expect.poll(height).toBeGreaterThan(before)
      await comment.fill('One line\n'.repeat(80))
      await expect.poll(height).toBeLessThan(page.viewportSize()!.height)
      await expect(comment).toHaveCSS('overflow-y', 'auto')
      await comment.fill('')
      await expect.poll(height).toBe(before)
    })

    await test.step('the mentioned Member hears of it', async () => {
      await friendPage.goto('/inbox?tab=mentions')
      await expect(friendPage.getByText('mentioned you').first()).toBeVisible()
    })

    await test.step('Ctrl+Enter posts with a name suggested', async () => {
      await comment.pressSequentially('Nobody here is @ui_mention_f')
      await expect(suggested).toBeVisible()
      await page.keyboard.press('Control+Enter')
      await expect(page.locator('p').getByText('Nobody here is @ui_mention_f')).toBeVisible()
      await expect(suggestions).toHaveCount(0)
    })

    await test.step('in a dialog, Escape closes the names and a click picks one', async () => {
      await page.reload()
      // The innermost box that holds both the comment and its menu.
      await page
        .locator('div')
        .filter({ hasText: 'Nobody here is @ui_mention_f' })
        .filter({ has: page.getByRole('button', { name: 'Open options' }) })
        .last()
        .getByRole('button', { name: 'Open options' })
        .click()
      await page.getByRole('menuitem', { name: 'Edit', exact: true }).click()
      const dialog = page.getByRole('dialog').filter({ hasText: 'Edit comment' })
      const field = dialog.getByRole('combobox', { name: 'Comment', exact: true })
      await expect(field).toBeFocused()
      await page.keyboard.press('Control+End')
      await expect(suggested).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(suggestions).toHaveCount(0)
      await expect(field).toBeVisible()

      await field.pressSequentially('r')
      // Inside the dialog, where its focus trap lets the keyboard and touch reach.
      await expect(dialog.getByRole('listbox', { name: 'Members' })).toBeVisible()
      await suggested.click()
      await expect(field).toHaveValue(`Nobody here is @${friend.username} `)
      await expect(field).toBeFocused()
      await page.keyboard.press('Control+Enter')
      await expect(dialog).toHaveCount(0)
      await expect(link()).toHaveCount(2)
    })

    await test.step('the rules suggest and link names too', async () => {
      await page.getByRole('button', { name: 'Manage', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Rules', exact: true }).click()
      const rules = page.getByRole('combobox', { name: 'Rules' })
      await rules.fill('')
      await rules.pressSequentially('Judge: @ui_mention_f')
      await suggested.click()
      await expect(rules).toHaveValue(`Judge: @${friend.username} `)
      await page.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(
        link(page.locator('section').filter({ hasText: 'How this resolves' }))
      ).toBeVisible()
    })
  } finally {
    await friendPage.close()
  }
})
