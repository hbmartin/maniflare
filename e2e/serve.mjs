// Serves the built Worker (web/.open-next plus the API) for the end-to-end
// tests: a fresh local D1, KV and R2 under .wrangler/e2e, migrations
// applied, sign-in codes logged instead of emailed. Its output goes to
// .wrangler/e2e/dev.log, where the tests read the codes.
import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { getPlatformProxy } from 'wrangler'

const root = join(import.meta.dirname, '..')
const webkit = process.env.E2E_BROWSER === 'webkit'
const state = join(root, webkit ? '.wrangler/e2e-webkit' : '.wrangler/e2e')
export const PORT = Number(process.env.E2E_PORT ?? (webkit ? 8801 : 8799))
export const OPERATOR_EMAIL = 'operator@e2e.test'

rmSync(state, { recursive: true, force: true })
mkdirSync(state, { recursive: true })

const wrangler = join(root, 'node_modules/.bin/wrangler')
const migrate = spawnSync(
  wrangler,
  ['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state],
  { cwd: root, stdio: 'inherit', env: { ...process.env, CI: '1' } }
)
if (migrate.status !== 0) process.exit(migrate.status ?? 1)

const vars = {
  BETTER_AUTH_SECRET: 'e2e-secret-that-is-at-least-32-characters-long',
  INITIAL_ADMIN_EMAILS: [
    OPERATOR_EMAIL,
    'auth-history@e2e.test',
    'auth-viewport@e2e.test',
    'sign-in-current@e2e.test',
    'sign-in-switch@e2e.test',
    'ui-account@e2e.test',
    'ui-username-only@e2e.test',
    'ui-profile@e2e.test',
    'ui-profile-viewer@e2e.test',
    'ui-browse@e2e.test',
    'ui-browse-reader@e2e.test',
    'ui-browse-creator@e2e.test',
    'ui-browse-pagination@e2e.test',
    'ui-browse-followed@e2e.test',
    'ui-topic-urls@e2e.test',
    'ui-query-navigation@e2e.test',
    'ui-home@e2e.test',
    'ui-nav@e2e.test',
    'ui-learning@e2e.test',
    'ui-draft-refresh@e2e.test',
    'ui-discovery@e2e.test',
    'ui-discovery-author@e2e.test',
    'ui-no-has@e2e.test',
    'ui-headers@e2e.test',
    'ui-sign-out@e2e.test',
    'ui-analytics@e2e.test',
    'ui-analytics-refresh@e2e.test',
    'ui-page-analytics@e2e.test',
    'ui-not-found@e2e.test',
    'ui-manage@e2e.test',
    // Stage 3, Shell and Inbox (e2e/ui-shell.spec.ts).
    'ui-shell-nav@e2e.test',
    'ui-shell-phone@e2e.test',
    'ui-shell-inbox@e2e.test',
    'ui-manage-viewer@e2e.test',
    'ui-redirects@e2e.test',
    // Stage 3: Home (e2e/ui-home.spec.ts), My bets, profiles, Settings and
    // Performance (e2e/ui-me.spec.ts), and Club (e2e/ui-club.spec.ts).
    'ui-home-creator@e2e.test',
    'ui-home-bettor@e2e.test',
    'me-bets@e2e.test',
    'me-profile@e2e.test',
    'me-profile-viewer@e2e.test',
    'me-settings@e2e.test',
    'me-performance@e2e.test',
    'ui-club@e2e.test',
    'ui-club-author@e2e.test',
    // Stage 4, design system (e2e/ui-design.spec.ts).
    'ui-design-admin@e2e.test',
    'ui-design-bettor@e2e.test',
    'ui-design-newcomer@e2e.test',
    // Stage 4: the market page (e2e/ui-market.spec.ts).
    'ui-market-author@e2e.test',
    'ui-market-bettor@e2e.test',
    'ui-market-resolver@e2e.test',
    'ui-market-caller@e2e.test',
    'ui-market-latecomer@e2e.test',
    'ui-market-banner@e2e.test',
    'ui-club-redirects@e2e.test',
    'deactivated@e2e.test',
    // Stage 4, layout (e2e/ui-layout.spec.ts). ui-layout-invitee joins on an
    // Invitation instead.
    'ui-layout-phone@e2e.test',
    'ui-layout-titles@e2e.test',
    'ui-layout-card@e2e.test',
    'ui-layout-send@e2e.test',
    'ui-layout-invite@e2e.test',
    // Stage 4: the market chart (e2e/ui-chart.spec.ts).
    'ui-chart@e2e.test',
    'ui-chart-choice@e2e.test',
    // Stage 5: How it works (e2e/ui-learn.spec.ts).
    'ui-learn-reader@e2e.test',
    'ui-learn-bettor@e2e.test',
    'ui-learn-simulator@e2e.test',
    // Stage 5: welcome (e2e/ui-welcome.spec.ts). The newcomers join on its
    // Invitations instead.
    'ui-welcome-inviter@e2e.test',
    // Stage 5: Create (e2e/ui-create.spec.ts).
    'ui-create-templates@e2e.test',
    'ui-create-rules@e2e.test',
    'ui-create-topics@e2e.test',
    'ui-create-cover@e2e.test',
    // Stage 5: Admin (e2e/ui-admin.spec.ts). ui-admin-member joins on an
    // Invitation instead.
    'ui-admin@e2e.test',
    'ui-admin-danger@e2e.test',
    // Stage 5: motion (e2e/ui-motion.spec.ts).
    'ui-motion-author@e2e.test',
    'ui-motion-winner@e2e.test',
    'ui-motion-loser@e2e.test',
    'ui-motion-calm@e2e.test',
    // The cold-browser JavaScript budget (e2e/client-budget.spec.ts).
    'ui-budget@e2e.test',
    // Review fixes: the resolve panel scrolls into view (e2e/ui-market.spec.ts).
    'ui-resolve-scroll@e2e.test',
    // A comment's embeds, and Your position without script (e2e/ui-market.spec.ts).
    'ui-market-embeds@e2e.test',
    'ui-market-no-script@e2e.test',
    'ui-bar-author@e2e.test',
    'ui-bar-bettor@e2e.test',
    // Review fixes for #178–#182 (e2e/ui-home.spec.ts, e2e/ui-market.spec.ts).
    'ui-home-keep@e2e.test',
    'ui-home-keep-maker@e2e.test',
    'ui-rules-draft@e2e.test',
    'ui-liquidity-closed@e2e.test',
    'ui-pinned-author@e2e.test',
    'ui-pinned-admin@e2e.test',
    'ui-tabs-deferred@e2e.test',
    'ui-prompt-author@e2e.test',
    'ui-cancel-author@e2e.test',
    'ui-cancel-holder@e2e.test',
    // Review fixes for #188 (e2e/ui-market.spec.ts).
    'ui-resolve-deadline@e2e.test',
    // A market's cover, changed from Manage (e2e/ui-market.spec.ts).
    'ui-cover-manage@e2e.test',
    // Review fixes for #217 (e2e/ui-motion.spec.ts, ui-home.spec.ts, ui-me.spec.ts).
    'ui-reveal-author@e2e.test',
    'ui-reveal-bettor@e2e.test',
    'ui-ticker-member@e2e.test',
    'me-birthday@e2e.test',
    // Review fixes for #220 (e2e/ui-market.spec.ts).
    'ui-cover-retry@e2e.test',
    // Review fixes for #222 (e2e/ui-market.spec.ts).
    'ui-share-retry@e2e.test',
    // The market page's design fixes (e2e/ui-chart.spec.ts, ui-create.spec.ts,
    // ui-market.spec.ts).
    'ui-chart-empty@e2e.test',
    'ui-create-format-rules@e2e.test',
    'ui-market-edges@e2e.test',
    // Mentions (e2e/ui-mentions.spec.ts).
    'ui-mention-author@e2e.test',
    'ui-mention-friend@e2e.test',
    // Typing before the page is ready (e2e/early-input.spec.ts).
    'ui-early-typist@e2e.test',
  ].join(','),
  EMAIL_DELIVERY: 'log',
  ANALYTICS_SQL_DISABLED: 'true',
  // The Chromium privacy spec serves local stand-ins for both trackers.
  ...(!webkit && {
    WEB_ANALYTICS_TOKEN: '0123456789abcdef0123456789abcdef',
    UMAMI_WEBSITE_ID: '00000000-0000-4000-8000-000000000001',
  }),
}
const branding = process.env.E2E_BRANDING ?? 'full'
if (branding === 'full') {
  Object.assign(vars, {
    INSTANCE_NAME: 'E2E Markets',
    INSTANCE_DESCRIPTION: 'Forecasts for our test community.',
    INSTANCE_LOGO_FILE: 'community.png',
    INSTANCE_FAVICON_FILE: 'community.ico',
    INSTANCE_ACCENT_COLOR: '#006c67',
  })
  const local = await getPlatformProxy({
    configPath: join(root, 'wrangler.jsonc'),
    persist: { path: join(state, 'v3') },
    remoteBindings: false,
  })
  try {
    await local.env.MEDIA.put(
      'branding/community.png',
      readFileSync(join(root, 'web/public/logo.png'))
    )
    await local.env.MEDIA.put(
      'branding/community.ico',
      readFileSync(join(root, 'web/public/favicon.ico'))
    )
  } finally {
    await local.dispose()
  }
} else if (branding === 'partial') {
  Object.assign(vars, {
    INSTANCE_DESCRIPTION: 'Forecasts for our test community.',
    INSTANCE_LOGO_FILE: 'missing.png',
    INSTANCE_FAVICON_FILE: 'missing.ico',
    INSTANCE_ACCENT_COLOR: 'not-a-color',
  })
}
const log = createWriteStream(join(state, 'dev.log'))
const dev = spawn(
  wrangler,
  [
    'dev',
    // Without remote bindings: the Analytics SQL binding (Admin → Analytics)
    // has no local version, and would otherwise connect to an account.
    '--local',
    '--port',
    String(PORT),
    '--persist-to',
    state,
    ...Object.entries(vars).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
  ],
  { cwd: root, env: { ...process.env, CI: '1' } }
)
for (const stream of [dev.stdout, dev.stderr]) {
  stream.pipe(log)
  stream.pipe(process.stdout)
}
dev.on('exit', (code) => process.exit(code ?? 0))
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => dev.kill(signal))
