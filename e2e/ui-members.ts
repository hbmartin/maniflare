import { expect, type Page } from '@playwright/test'

import { codesSentTo, nextCode } from './codes'

const visitorAddresses = {
  account: '10.0.2.1',
  profile: '10.0.2.2',
  browse: '10.0.2.3',
  home: '10.0.2.4',
  headers: '10.0.2.5',
  'sign-out': '10.0.2.6',
  'profile-viewer': '10.0.2.7',
  'topic-urls': '10.0.2.8',
  'query-navigation': '10.0.2.9',
  'username-only': '10.0.2.10',
  'browse-reader': '10.0.2.11',
  'browse-creator': '10.0.2.12',
  'browse-pagination': '10.0.2.13',
  'browse-followed': '10.0.2.14',
  nav: '10.0.2.15',
  discovery: '10.0.2.16',
  'discovery-author': '10.0.2.17',
  'no-has': '10.0.2.18',
  'no-has-member': '10.0.2.19',
  learning: '10.0.2.20',
  'draft-refresh': '10.0.2.21',
  analytics: '10.0.2.22',
  'page-analytics': '10.0.2.23',
  'analytics-refresh': '10.0.2.24',
  'not-found': '10.0.2.25',
  manage: '10.0.2.26',
  'manage-viewer': '10.0.2.27',
  redirects: '10.0.2.28',
  'home-creator': '10.0.5.1',
  'home-bettor': '10.0.5.2',
  // The Club (ui-club.spec.ts).
  club: '10.0.6.1',
  'club-author': '10.0.6.2',
  'club-redirects': '10.0.6.3',
  // Stage 3, Shell and Inbox: a range of its own.
  'shell-nav': '10.0.2.101',
  'shell-phone': '10.0.2.102',
  'shell-inbox': '10.0.2.103',
  'shell-member': '10.0.2.104',
  // Stage 4, layout (ui-layout.spec.ts).
  'layout-phone': '10.0.8.1',
  'layout-titles': '10.0.8.2',
  'layout-card': '10.0.8.3',
  'layout-send': '10.0.8.4',
  'layout-invite': '10.0.8.5',
  // Joins on an invitation from layout-invite, so not an initial Admin.
  'layout-invitee': '10.0.8.6',
  // Stage 4, the market chart (e2e/ui-chart.spec.ts).
  chart: '10.0.9.1',
  'chart-choice': '10.0.9.2',
  // Stage 4, the market page (ui-market.spec.ts).
  'market-author': '10.0.10.1',
  'market-bettor': '10.0.10.2',
  'market-resolver': '10.0.10.3',
  'market-caller': '10.0.10.4',
  'market-latecomer': '10.0.10.5',
  'market-banner': '10.0.10.6',
  // Stage 5, How it works (e2e/ui-learn.spec.ts).
  'learn-reader': '10.0.12.1',
  'learn-bettor': '10.0.12.2',
  'learn-simulator': '10.0.12.3',
  // Stage 5, Create (ui-create.spec.ts).
  'create-templates': '10.0.13.1',
  'create-rules': '10.0.13.2',
  'create-topics': '10.0.13.3',
  'create-cover': '10.0.13.4',
  // Stage 5, motion (ui-motion.spec.ts).
  'motion-author': '10.0.15.1',
  'motion-winner': '10.0.15.2',
  'motion-loser': '10.0.15.3',
  'motion-calm': '10.0.15.4',
  // The cold-browser JavaScript budget (e2e/client-budget.spec.ts).
  budget: '10.0.16.1',
  // Review fixes: the resolve panel scrolls into view (ui-market.spec.ts).
  'resolve-scroll': '10.0.17.1',
  // A comment's embeds, and Your position without script (ui-market.spec.ts).
  'market-embeds': '10.0.18.1',
  'market-no-script': '10.0.18.2',
  // The sticky bet bar and two-answer rows on a phone (ui-market.spec.ts).
  'bar-author': '10.0.19.1',
  'bar-bettor': '10.0.19.2',
  // Review fixes for #178–#182: Home keeps a Member's choices and focus
  // (ui-home.spec.ts); the market's Rules draft, Liquidity, pinned toolbar
  // and deferred tabs (ui-market.spec.ts).
  'home-keep': '10.0.20.1',
  'home-keep-maker': '10.0.20.2',
  'rules-draft': '10.0.20.3',
  'liquidity-closed': '10.0.20.4',
  'pinned-author': '10.0.20.5',
  'pinned-admin': '10.0.20.6',
  'tabs-deferred': '10.0.20.7',
  'prompt-author': '10.0.20.8',
  'prompt-member': '10.0.20.9',
  'cancel-author': '10.0.20.10',
  'cancel-holder': '10.0.20.11',
  // Review fixes for #188: a resolver open across the deadline (ui-market.spec.ts).
  'resolve-deadline': '10.0.21.1',
  // A market's cover, changed from Manage (ui-market.spec.ts).
  'cover-manage': '10.0.22.1',
  // Review fixes for #217: the reveal (ui-motion.spec.ts) and the ticker (ui-home.spec.ts).
  'reveal-author': '10.0.23.1',
  'reveal-bettor': '10.0.23.2',
  'ticker-member': '10.0.23.3',
  // Review fixes for #220: Cover emoji that couldn't load, on a phone (ui-market.spec.ts).
  'cover-retry': '10.0.24.1',
  // Review fixes for #222: Share that couldn't load, inside a bet ticket (ui-market.spec.ts).
  'share-retry': '10.0.25.1',
  // The market page's design fixes: a chart before its first bet (ui-chart.spec.ts),
  // rules that follow the answer format (ui-create.spec.ts), one gutter (ui-market.spec.ts).
  'chart-empty': '10.0.26.1',
  'create-format-rules': '10.0.26.2',
  'market-edges': '10.0.26.3',
  // Invited, so not an Admin: the market's menu is ⋯, not Manage.
  'market-edges-member': '10.0.26.4',
  // Mentions (ui-mentions.spec.ts).
  'mention-author': '10.0.27.1',
  'mention-friend': '10.0.27.2',
  // Typing before the page is ready (early-input.spec.ts).
  'early-typist': '10.0.28.1',
}

export async function signIn(page: Page, fixture: keyof typeof visitorAddresses) {
  const email = 'ui-' + fixture + '@e2e.test'
  // Give separate visitors independent sign-in rate limits.
  const headers = { 'cf-connecting-ip': visitorAddresses[fixture] }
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
}

export async function join(page: Page, fixture: keyof typeof visitorAddresses) {
  const username = 'ui_' + fixture.replaceAll('-', '_')
  const response = await page.request.post('/api/createuser', {
    data: { username },
  })
  expect(response.ok(), await response.text()).toBe(true)
  const { user } = await response.json()
  return { id: user.id as string, username }
}
