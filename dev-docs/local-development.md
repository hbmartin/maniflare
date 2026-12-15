# Local development

Everything runs on your machine through Wrangler: D1, KV, R2, the Durable
Objects, the email queue, the Workflow and the Analytics Engine datasets are
local copies, kept in `.wrangler/state`. No Cloudflare account is needed.
The scripts run Wrangler with `--local`: the Analytics SQL binding works only
when deployed, so Admin → Analytics says it's unavailable locally.

## Prerequisites

- Node.js 22 and [pnpm](https://pnpm.io/installation) (version pinned in `package.json`)

## Start

With Corepack, run `corepack enable` once to use the pinned pnpm version.
When switching an existing checkout from Yarn, remove the old `node_modules`
directories before installing.

```shell
pnpm install --frozen-lockfile
cp .dev.vars.example .dev.vars
```

In `.dev.vars`, set `BETTER_AUTH_SECRET` to any 32+ characters and
`INITIAL_ADMIN_EMAILS` to an address of yours (it never receives mail
locally). Then:

```shell
pnpm dev
```

This applies the migrations to the local database, then runs the API Worker
(`worker/api-only.ts`, http://localhost:8787) and `next dev`
(http://localhost:3000), which sends `/api` and `/media` to the API.
`web/.env.local.template` lists `next dev`'s optional settings.

Open http://localhost:3000, sign in with your `INITIAL_ADMIN_EMAILS` address,
and open the `url` from the `sign-in code` line in the `api` output (or copy
its `code`). Open the link in the browser that requested it for automatic
sign-in. In a different browser or private window, confirm the displayed
account. Emails are printed there too. The local dev scripts pass
`EMAIL_DELIVERY=log`.

To invite someone, use **Admin → Invitations**, then sign in as them in a
private window; their code and link are printed the same way.

## The whole Worker

`pnpm dev` serves pages with `next dev`. To run what deploys (OpenNext pages,
the API, the Durable Objects and the cron trigger in one Worker):

```shell
pnpm build
pnpm preview
```

It serves http://localhost:8787.

## Scheduled jobs

Both `pnpm dev` and `pnpm preview` accept cron firings:

```shell
curl "http://localhost:8787/cdn-cgi/local/scheduled?cron=*+*+*+*+*"
```

That runs the jobs due in the current minute. Add `&time=<epoch ms>` to fire
another minute, such as 02:30 in the instance timezone for the daily ones. Or
run any job from **Admin → Scheduled jobs**.

## Database

- The schema is in `common/src/db/schema/`. After changing it, run
  `pnpm db:generate` to write a migration to `migrations/`, then
  `pnpm db:migrate:local`.
- Query the local database:
  `pnpm exec wrangler d1 execute DB --local --command "select count(*) from users"`.
- Start over: stop the servers and delete `.wrangler/state`.

## Checks

| Command                 | What it runs                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `pnpm build:ci`         | Builds `common` and `backend/shared`, which the typechecks read.                                                  |
| `pnpm typecheck`        | Web, API, scheduler, the shared tests, the Worker, the browser tests and the installer.                           |
| `pnpm typecheck:worker` | The Worker and its tests, with types from `wrangler types`.                                                       |
| `pnpm lint`             | ESLint and the mechanical rules on application packages.                                                          |
| `pnpm test`             | Vitest's `common`, `backend`, `web` and `scripts` projects (`vitest.config.mts`); each has its own `test:` alias. |
| `pnpm test:worker`      | Vitest in workerd: every endpoint, the Durable Objects, jobs and email.                                           |
| `pnpm test:installer`   | Vitest in workerd: the deployment installer.                                                                      |
| `pnpm test:e2e`         | Playwright against the built Worker (`pnpm build` first).                                                         |
| `pnpm check:bundle`     | The deploy bundle's size, and that no import was dropped (`pnpm build` first).                                    |

To run a single unit test, pass the project, file filter and test title.
`pnpm exec vitest run --project backend remove-liquidity -t 'announces nothing when a credit fails'`
runs one test. For a workerd suite, pass the file filter to `pnpm test:worker`
or `pnpm test:installer`.

Web tests run in Node by default. Add `// @vitest-environment happy-dom` at the
top of a test file that needs a browser DOM.

The bundle check runs on Linux and macOS.

The browser suite starts with all branding overrides enabled. To run its
signed-out branding check with the defaults or with a custom description and
unavailable images, set `E2E_BRANDING=default` or `E2E_BRANDING=partial` and
run `pnpm test:e2e -g 'renders instance branding before hydration'`.

The pre-commit hook runs ESLint and Oxfmt on staged files.

Use `pnpm verify --plan` to preview the local checks. Use
`pnpm verify --affected --plan` or `pnpm test:affected:list` to see the checks
selected by the diff, and then `pnpm verify --affected` to run them. Selection
uses the merge base with `origin/main` by default. Pass `--base <revision>` to
compare against another revision. API code changes run the full Worker test suite
because suites in other domains can call the changed endpoints over HTTP. Direct
edits to existing Worker test files run those suites. Use `pnpm verify --full --plan` to preview
the full merge checks and the extra checks the diff selects. Install Chromium
and WebKit through Playwright before running the browser checks locally. The
WebKit pilot uses tagged sign-in and history scenarios. Chromium runs the full
browser suite.

`pnpm check:architecture` checks resolved imports and cycles, and
`pnpm check:dead-code` checks unused files, exports and dependency declarations.
When a tool or the runtime loads a module by convention, give Fallow a precise
entry point and test that discovery. Run `pnpm lint:typed` after `pnpm
types:worker` to check unhandled promises and mismatched async callbacks in
the Worker, coordinator, queue and scheduler.

Replay a property test failure with `FAST_CHECK_SEED` and `FAST_CHECK_PATH`
from the error, and use Vitest's file and `-t` filters to select the property.
`pnpm test:mutation:pilot` runs the scoped Stryker experiment on demand.
Run the realtime fan-out check locally with `pnpm test:realtime-load`.

The Oxlint 1.97 pilot ran the same two Promise checks on six Worker entry and
runtime files under Node 22. Median warm runs were 10.87 s for ESLint and 1.19 s
for Oxlint on the development host. The broader 27-file comparison stopped
when Oxlint's TypeScript backend rejected the shared project's Node 10 module
resolution setting. ESLint also supplies the fresh hook-argument selector and
the existing Next.js, accessibility, lodash and unused-import checks. A
migration needs equivalent results on those rules and the custom fixtures.
