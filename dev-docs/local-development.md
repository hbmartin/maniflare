# Local development

Everything runs on your machine through Wrangler: D1, KV, R2, the Durable
Objects, the email queue and the Workflow are local copies, kept in
`.wrangler/state`. No Cloudflare account is needed.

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
| `pnpm lint`             | ESLint on common, API and shared.                                                                                 |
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

The pre-commit hook runs ESLint and Prettier on staged files.
