# Maniflare

A members-only prediction market for a community you run, on Cloudflare. It's
a fork of [Manifold](https://github.com/manifoldmarkets/manifold): Markets
(yes/no, multiple choice, numeric and date), trading with play money (mana)
and limit orders, comments, Topics, leagues, quests and achievements, loans,
bounties and managrams. Nobody signs up: an Admin sends Invitations.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hbmartin/maniflare)

It needs the Workers Paid plan, and a domain on Cloudflare to send email.
Before email is set up, sign-in codes are written to the Worker's logs. See
[self-hosting](./dev-docs/self-hosting.md) for the first sign-in, a custom
domain, email and the settings.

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
  Analytics Engine for events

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
