# Maniflare

A members-only prediction market for a community you run, on Cloudflare. It's
a fork of [Manifold](https://github.com/manifoldmarkets/manifold): Markets
(yes/no, multiple choice, numeric and date), trading with play money (mana)
and limit orders, comments, Topics, leagues, quests and achievements, loans,
bounties and managrams. Nobody signs up: an Admin sends Invitations.

## Quickstart

You'll need Node.js 22 with Corepack and a Cloudflare account with Workers
Paid, R2 enabled, a registered `workers.dev` subdomain, and an active zone
using Cloudflare DNS.

Clone Maniflare and enable Email Sending on a dedicated subdomain in that
account. Replace `maniflare-mail.example.com` with your own sending subdomain.

```sh
git clone https://github.com/hbmartin/maniflare.git
cd maniflare
corepack enable
pnpm install --frozen-lockfile
pnpm exec wrangler login
pnpm exec wrangler email sending enable maniflare-mail.example.com
```

Once Cloudflare enables sending, replace the example inbox and sender address
below. The deploy script provisions the D1 database on a first deployment and
applies migrations before uploading the Worker.

```sh
(
  umask 077
  cat > .dev.vars.production <<EOF
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
INITIAL_ADMIN_EMAILS=you@example.com
EMAIL_FROM=no-reply@maniflare-mail.example.com
EOF
)
pnpm build &&
  pnpm run deploy --secrets-file .dev.vars.production &&
  rm .dev.vars.production
```

Open the deployed URL, enter your admin email, and sign in with the link or
code from your inbox. Pick a username, then send your first invitation from
**Admin → Invitations**.

See the [self-hosting guide](./dev-docs/self-hosting.md) for account setup and
deployment details, or [local development](./dev-docs/local-development.md)
to run Maniflare on your machine.

## How it runs

One Worker serves everything:

- the web app: Next.js pages rendered on request, through
  [OpenNext](https://opennext.js.org/cloudflare)
- the API under `/api` ([Hono](https://hono.dev)), signed in with one-time
  email codes ([better-auth](https://www.better-auth.com))
- D1 for the data, with a Durable Object that runs every change that moves
  mana one at a time
- a Durable Object for live updates over `/ws`
- a cron trigger every minute for scheduled jobs, and Workflows for long ones
- Email Service through a Queue, R2 for uploads, KV for sessions, and
  Analytics Engine for events and for how the Worker runs, read on
  Admin → Analytics
- optional Cloudflare Web Analytics for pageviews and Core Web Vitals

## Working on it

[Local development](./dev-docs/local-development.md) runs it all on your
machine with Wrangler.

- `web/`: pages, components and hooks (React, Next.js, Tailwind)
- `backend/api/`: the endpoints; `backend/shared/`: the data layer, Durable
  Object logic, email and jobs; `backend/scheduler/`: the scheduled jobs
- `common/`: types and logic shared by both sides, the market math, and the
  database schema (`common/src/db/schema/`, Drizzle)
- `worker/`: the Worker's entry points and its tests
- `migrations/`: D1 migrations

[`GLOSSARY.md`](./GLOSSARY.md) defines the terms, and
[`dev-docs/adr/`](./dev-docs/adr/) records the decisions behind the design.

## License

MIT, as Manifold. See [LICENSE.md](./LICENSE.md).
