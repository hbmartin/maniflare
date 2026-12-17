import { expect, test, type Page } from '@playwright/test'

import { codesSentTo, nextCode } from './codes'

// Stage 4, design system: the accent, the Yes/No pair and the mana note.
// Its Members sign in from 10.0.7.x so their sign-in limits are their own.
const visitors = {
  'design-admin': '10.0.7.1',
  'design-bettor': '10.0.7.2',
  'design-newcomer': '10.0.7.3',
} as const

async function member(page: Page, fixture: keyof typeof visitors) {
  const email = 'ui-' + fixture + '@e2e.test'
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
  const joined = await page.request.post('/api/createuser', {
    data: { username: 'ui_' + fixture.replaceAll('-', '_') },
  })
  expect(joined.ok(), await joined.text()).toBe(true)
}

// The stock primary-500, which an instance without a valid accent keeps.
const STOCK_PRIMARY = 'rgb(37, 92, 221)'

test('the primary button wears the stock primary unless an accent is set', async ({ page }) => {
  await member(page, 'design-admin')
  await page.goto('/styles')
  const primary = page.getByRole('button', { name: 'Primary (indigo)' })
  await expect(primary).toBeVisible()
  const [background, accent] = await primary.evaluate((button) => {
    const probe = document.createElement('div')
    probe.style.backgroundColor = 'rgb(var(--color-primary-500))'
    document.body.append(probe)
    const resolved = getComputedStyle(probe).backgroundColor
    probe.remove()
    return [getComputedStyle(button).backgroundColor, resolved]
  })
  expect(background).toBe(accent)
  // The full branding run sets INSTANCE_ACCENT_COLOR; the default and
  // partial runs set none or an invalid one, which falls back to stock.
  if ((process.env.E2E_BRANDING ?? 'full') === 'full') expect(background).not.toBe(STOCK_PRIMARY)
  else expect(background).toBe(STOCK_PRIMARY)
})

test('Yes and No bet buttons have equal weight, in teal and rose', async ({ page }) => {
  await member(page, 'design-bettor')
  const created = await page.request.post('/api/v0/market', {
    data: {
      question: 'Will the harbour lights be lit by Friday?',
      closeTime: Date.now() + 3 * 86_400_000,
      liquidityTier: 100,
      outcomeType: 'BINARY',
      initialProb: 50,
    },
  })
  expect(created.ok(), await created.text()).toBe(true)
  const { url } = await created.json()
  await page.goto(new URL(url, 'http://localhost').pathname)

  const main = page.getByRole('main')
  const style = (name: RegExp) =>
    main
      .getByRole('button', { name })
      .first()
      .evaluate((button) => {
        const computed = getComputedStyle(button)
        return { weight: computed.fontWeight, background: computed.backgroundColor }
      })
  const yes = await style(/^Bet yes$/i)
  const no = await style(/^Bet no$/i)
  expect(yes.weight).toBe(no.weight)
  expect(yes.background).toBe('rgb(15, 118, 110)') // teal-700
  expect(no.background).toBe('rgb(190, 18, 60)') // rose-700
})

// React marks the elements it has hydrated; until then a note that only
// shows after hydration can't have shown yet.
const hydrated = (page: Page) =>
  page.waitForFunction(() =>
    Object.keys(document.getElementById('main-content') ?? {}).some((key) =>
      key.startsWith('__reactFiber')
    )
  )

test('the note that Ṁ is play money shows once', async ({ page }) => {
  // A Member of its own: each test starts with empty storage.
  await member(page, 'design-newcomer')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  const sidebar = page.getByRole('navigation', { name: 'Sidebar' })
  await expect(sidebar.getByRole('note', { name: 'About mana' })).toContainText('Ṁ is mana')

  await page.reload()
  await hydrated(page)
  await expect(sidebar).toBeVisible()
  await expect(page.getByRole('note', { name: 'About mana' })).toHaveCount(0)
})
