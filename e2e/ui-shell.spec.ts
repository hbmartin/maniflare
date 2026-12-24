import { expect, test } from '@playwright/test'

import { openAvatarMenu } from './navigation'
import { join, signIn } from './ui-members'

// Stage 3 of the UI review, the shell: five destinations (and Invite in the
// sidebar), the avatar menu, the footer, Manalinks in Admin, and the Inbox.

test('the sidebar has five destinations and Invite, and the avatar menu works from the keyboard', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page, 'shell-nav')
  const { username } = await join(page, 'shell-nav')
  await page.setViewportSize({ width: 1364, height: 844 })
  await page.goto('/')

  const sidebar = page.getByRole('navigation', { name: 'Sidebar' })
  // Every e2e visitor joins as an Admin, so Invite shows.
  await expect(sidebar.getByRole('list').getByRole('link')).toHaveText([
    'Markets',
    'My bets',
    'Create',
    'Club',
    /Inbox/,
    'Invite',
  ])
  await expect(sidebar.getByRole('link', { name: 'Club', exact: true })).toHaveAttribute(
    'href',
    '/club'
  )
  await expect(sidebar.getByRole('link', { name: 'Invite', exact: true })).toHaveAttribute(
    'href',
    '/me/invitations'
  )
  await expect(page.getByRole('button', { name: 'More', exact: true })).toHaveCount(0)

  const avatar = sidebar.locator('button[data-avatar-menu]')
  await expect(avatar).toContainText(username)
  await avatar.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  // Every e2e visitor joins as an Admin, so Invite and Admin both show.
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Your profile',
    'Performance',
    'Send mana',
    'Invite',
    'Settings',
    'Auto',
    'Light',
    'Dark',
    'How it works',
    /Admin\s*$/,
    'Sign out',
  ])
  for (const [name, href] of [
    ['Your profile', '/' + username],
    ['Performance', `/${username}/performance`],
    ['Send mana', '/send-mana'],
    ['Invite', '/me/invitations'],
    ['Settings', '/settings'],
    ['How it works', '/how-it-works'],
  ]) {
    await expect(menu.getByRole('menuitem', { name, exact: true })).toHaveAttribute('href', href)
  }
  await expect(menu.getByRole('menuitem', { name: /Admin\s*$/ })).toHaveAttribute('href', '/admin')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(avatar).toBeFocused()

  // The theme changes from inside the menu.
  await page.keyboard.press('ArrowDown')
  await menu.getByRole('menuitem', { name: 'Dark', exact: true }).click()
  await expect(page.locator('html')).toHaveClass(/\bdark\b/)
  await (await openAvatarMenu(page)).getByRole('menuitem', { name: 'Auto', exact: true }).click()

  // Manalinks moved into Admin.
  const moved = await page.request.get('/links', { maxRedirects: 0 })
  expect(moved.status()).toBe(308)
  expect(moved.headers().location).toBe('/admin/manalinks')
  await (await openAvatarMenu(page)).getByRole('menuitem', { name: /Admin\s*$/ }).click()
  await expect(page).toHaveURL('/admin')
  await page.getByRole('link', { name: /^Manalinks/ }).click()
  await expect(page).toHaveURL('/admin/manalinks')
  await expect(page.getByRole('heading', { level: 1, name: 'Manalinks' })).toBeVisible()

  // Another Member has no Admin in the menu, and no Manalinks page.
  const invitation = await page.request.post('/api/admin-create-invitation', {
    data: { email: 'ui-shell-member@e2e.test', send: false },
  })
  expect(invitation.ok(), await invitation.text()).toBe(true)
  const member = await browser.newPage({ baseURL, viewport: { width: 1364, height: 844 } })
  try {
    await signIn(member, 'shell-member')
    await join(member, 'shell-member')
    const hidden = await member.request.get('/admin/manalinks')
    expect(hidden.status()).toBe(404)
    await member.goto('/')
    const theirs = await openAvatarMenu(member)
    await expect(theirs.getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
    await expect(theirs.getByRole('menuitem', { name: /Admin\s*$/ })).toHaveCount(0)
  } finally {
    await member.close()
  }

  // Sign out uses the session's own sign-out.
  await (await openAvatarMenu(page)).getByRole('menuitem', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/sign-in/)
})

test('phones open the avatar menu from the header, and pages end with the footer', async ({
  page,
}) => {
  await signIn(page, 'shell-phone')
  const { username } = await join(page, 'shell-phone')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  const bar = page.getByRole('navigation', { name: 'Bottom navigation' })
  await expect(bar.getByRole('link')).toHaveText(['Markets', 'My bets', 'Create', 'Club', /Inbox/])
  // The header's Balance goes to My bets.
  await expect(page.locator('header a[href="/me/bets"]')).toContainText('Balance')
  const avatar = page.locator('header button[data-avatar-menu]')
  await expect(avatar).toHaveAccessibleName(username)
  const menu = await openAvatarMenu(page)
  await expect(menu).toBeInViewport()
  await menu.getByRole('menuitem', { name: 'Performance' }).click()
  await expect(page).toHaveURL(`/${username}/performance`)

  await page.goto('/how-it-works')
  const footer = page.getByRole('contentinfo')
  await expect(footer.getByRole('link')).toHaveText(['How it works', 'Settings', 'Invite'])
  await expect(page.getByRole('main').locator('footer')).toHaveCount(0)
  const footerBox = (await footer.boundingBox())!
  const barBox = (await bar.boundingBox())!
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect
    .poll(async () => (await footer.boundingBox())!.y + footerBox.height)
    .toBeLessThanOrEqual(barBox.y + 1)
  await footer.getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL('/settings')
})

test('the Inbox rolls up a day’s bonuses, names a market once, and opens old tab addresses', async ({
  page,
}) => {
  await signIn(page, 'shell-inbox')
  const { id: userId } = await join(page, 'shell-inbox')
  const time = Date.now()
  const base = {
    userId,
    isSeen: false,
    sourceUserName: 'ann',
    sourceUserUsername: 'ann',
    sourceUserAvatarUrl: '',
    sourceContractCreatorUsername: 'ann',
  }
  const sunny = {
    sourceContractId: 'sunny',
    sourceContractSlug: 'sunny',
    sourceTitle: 'Will it be sunny?',
    sourceContractTitle: 'Will it be sunny?',
  }
  const rain = {
    sourceContractId: 'rain',
    sourceContractSlug: 'rain',
    sourceTitle: 'Will it rain?',
    sourceContractTitle: 'Will it rain?',
  }
  const bonus = (id: string, amount: number, ago: number) => ({
    ...base,
    ...sunny,
    id,
    reason: 'unique_bettors_on_your_contract',
    sourceType: 'bonus',
    sourceId: id,
    sourceText: String(amount),
    createdTime: time - ago,
  })
  const comment = (id: string, ago: number) => ({
    ...base,
    ...rain,
    id,
    reason: 'all_comments_on_my_markets',
    sourceType: 'comment',
    sourceId: id,
    sourceText: 'Comment ' + id,
    createdTime: time - ago,
  })
  const notices = [
    bonus('b1', 10, 1000),
    bonus('b2', 15, 2000),
    {
      ...base,
      id: 'q1',
      reason: 'quest_payout',
      sourceType: 'quest_reward',
      sourceId: 'q1',
      sourceTitle: 'Quests',
      sourceText: '50',
      createdTime: time - 3000,
      data: { questType: 'MARKETS_CREATED', questCount: 1 },
    },
    comment('c1', 4000),
    // Yesterday's, also unread: next to today's in Unread.
    comment('c2', 86_400_000 + 4000),
  ]
  await page.route(
    (url) => url.pathname === '/api/get-notifications',
    (route) => route.fulfill({ json: notices })
  )
  await page.goto('/inbox')

  const unread = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Unread', exact: true }) })
  await expect(unread.getByText('Comment c2')).toBeVisible()
  // The second comment is about the same market as the first: named once.
  await expect(unread.getByText('Will it rain?', { exact: true })).toHaveCount(1)

  const rollup = unread.getByRole('button', { name: /^Ṁ75 in bonuses today/ })
  await expect(rollup).toHaveAttribute('aria-expanded', 'false')
  await expect(unread.getByText(/Bonus for/)).toHaveCount(0)
  await rollup.click()
  await expect(rollup).toHaveAttribute('aria-expanded', 'true')
  await expect(unread.getByText(/Bonus for/)).toHaveText([
    /25\s+Bonus for\s+2 new traders\s+on\s+Will it be sunny\?/,
    /50\s+Bonus for\s+completing the/,
  ])

  for (const [address, tab] of [
    ['/inbox?tab=general', 'All'],
    ['/inbox?tab=following', 'New markets'],
    ['/inbox?tab=Mentions', 'Mentions'],
  ]) {
    await page.goto(address)
    await expect(page.getByRole('tab', { name: tab, exact: true })).toHaveAttribute(
      'aria-selected',
      'true'
    )
  }
  await expect(page.getByText('New markets from members you follow.')).toHaveCount(0)
  await page.getByRole('tab', { name: 'New markets' }).click()
  await expect(page).toHaveURL(/tab=new-markets/)
  await expect(page.getByText('New markets from members you follow.')).toBeVisible()

  // Settings are all open: no section to expand first.
  await page.goto('/inbox?tab=settings')
  await expect(page.getByRole('heading', { name: 'Inbox settings' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Bonuses' })).toBeVisible()
  await expect(page.getByText('Quest bonuses', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Bonuses' })).toHaveCount(0)
})
