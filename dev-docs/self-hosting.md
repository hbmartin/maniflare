# Self-hosting

An instance is one Cloudflare Worker with its own database and storage, for a
community of up to a few thousand Users. Its Operator deploys it, signs in as
its first Admin, and invites everyone else. Nobody can sign up without an
Invitation.

## What you need

- A Cloudflare account on the **Workers Paid** plan. Rendering the web app
  needs more CPU time and a larger Worker than the free plan allows, and
  Email Sending only sends to addresses you haven't verified on a paid plan.
- To send email (sign-in codes, Invitations, notifications): a domain whose
  DNS is on Cloudflare. Until it's set up, emails are written to the Worker's
  logs, which is enough for the Operator's first sign-in.

## Deploy with the button

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/hbmartin/maniflare)

The button copies this repository to your GitHub or GitLab account, creates
the resources in `wrangler.jsonc`, and sets up Workers Builds to build and
deploy on every push:

- the D1 database (`DB`), the KV namespace (`KV`, sessions) and the R2
  bucket (`MEDIA`, uploaded images)
- the Durable Objects: `WriteCoordinator`, which runs every change that moves
  mana one at a time, and `Realtime`, which holds the live-update sockets
- the email queue and its dead-letter queue
- on deploy: the Workflow for long scheduled jobs, the every-minute cron
  trigger, and the Analytics Engine dataset (on its first event)

It asks for two secrets:

- `BETTER_AUTH_SECRET`: signs sessions. Use `openssl rand -hex 32`.
- `INITIAL_ADMIN_EMAILS`: your email address. Each address listed signs in as
  an Admin without an Invitation.

Workers Builds selects pnpm from `pnpm-lock.yaml` and uses the version pinned in
`package.json`. The build command is `pnpm run build` and the deploy command is
`pnpm run deploy`, which applies the database migrations before deploying. For
an existing Workers Builds project, update both commands in **Settings → Build**.

## Deploy from the command line

Install Node.js 22 and enable the pinned pnpm version with `corepack enable`.

```shell
git clone https://github.com/hbmartin/maniflare && cd maniflare
pnpm install --frozen-lockfile
pnpm exec wrangler login
```

The first deploy needs the secrets, in a file that git ignores:

```shell
cat > .dev.vars.production <<EOF
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
INITIAL_ADMIN_EMAILS=you@example.com
EOF
pnpm build
pnpm run deploy --secrets-file .dev.vars.production
rm .dev.vars.production
```

`pnpm run deploy` creates the database on the first run, applies the migrations,
and deploys. The other resources are created by `wrangler deploy`. Later
deploys are `pnpm build && pnpm run deploy`; change a secret with
`pnpm exec wrangler secret put NAME`.

## First sign-in

1. Open the Worker's address (`https://maniflare.<your-subdomain>.workers.dev`,
   or your custom domain).
2. Enter an address from `INITIAL_ADMIN_EMAILS`.
3. Find the code in the Worker's logs: in the dashboard, open the Worker and
   choose **Observability**, or run `pnpm exec wrangler tail` before asking for the
   code. It's the `sign-in code` line.
4. Pick a username. You're an Admin.

Invite Users from **Admin → Invitations**: an Invitation sets the User's
starting mana and, optionally, makes them an Admin or a Mod. Until email is
set up, Invitations and codes for invitees are in the logs too.

## Custom domain and email

1. Add a custom domain for the Worker, in `wrangler.jsonc`:

   ```jsonc
   "routes": [{ "pattern": "markets.example.com", "custom_domain": true }]
   ```

2. Set up the domain for Email Sending (this adds the DNS records it needs):

   ```shell
   pnpm exec wrangler email sending enable example.com
   ```

3. Set `EMAIL_FROM` in `wrangler.jsonc` `vars` to an address on that domain,
   such as `no-reply@example.com`, and deploy (push, with Workers Builds).
   Emails now go out.

`EMAIL_FROM` has to be on a domain set up for Email Sending: the service
refuses any other address. Sign-in codes and Invitations are sent at once,
not queued: a refused Invitation shows the Admin an error, and a refused code
is logged as `sign-in code not sent`. Notification emails go
through the `maniflare-email` queue, which retries each one ten times; those
still refused go to the dead-letter queue, `maniflare-email-dlq`. Nothing
reads that queue: if emails stop arriving, look at it under **Queues** in the
dashboard, fix the address or the domain, and expect the messages there to
expire after the queue's retention period rather than be sent.

Settings in `vars` are set again on every deploy, so change them in
`wrangler.jsonc` rather than in the dashboard.

## Settings

| Name                      | Kind             | What it does                                                                                                                                                                                                                             |
| ------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`      | secret, required | Signs sessions. Changing it signs everyone out.                                                                                                                                                                                          |
| `INITIAL_ADMIN_EMAILS`    | secret, required | Comma-separated addresses that sign in as Admins without an Invitation.                                                                                                                                                                  |
| `INSTANCE_NAME`           | var              | The name in the header, page titles and emails. Default `Maniflare`.                                                                                                                                                                     |
| `INSTANCE_TIMEZONE`       | var              | An IANA timezone: when a day starts for streaks, quests, free loans and the daily puzzle, and the clock daily jobs keep. Default `America/Los_Angeles`.                                                                                  |
| `EMAIL_FROM`              | var              | The address emails come from, on a domain set up for Email Sending. Empty: emails are written to the logs.                                                                                                                               |
| `INSTANCE_URL`            | var, recommended | The address links in scheduled jobs' emails use. Without it, the address a signed-in member's browser last used, which is right once members use one address. Set it if the Worker answers on several (a custom domain and workers.dev). |
| `UMAMI_WEBSITE_ID`        | var, optional    | Turns on Umami pageview analytics.                                                                                                                                                                                                       |
| `GIPHY_KEY`               | secret, optional | Turns on GIF search in the editor.                                                                                                                                                                                                       |
| `UNSUBSCRIBE_SIGNING_KEY` | secret, optional | Signs unsubscribe links. Without it they are signed with a key derived from `BETTER_AUTH_SECRET`.                                                                                                                                        |
| `EMAIL_DELIVERY`          | var, optional    | `log` writes emails to the logs even with `EMAIL_FROM` set.                                                                                                                                                                              |

## Running it

- **Scheduled jobs** run from a cron trigger every minute; the long ones run
  as Workflows. **Admin → Scheduled jobs** shows each job's last run and
  failure and can run one now.
- **Stats:** **Admin → Stats** counts Users, trades, Markets and comments over
  the last day, week and month. Events recorded by the app are in Workers
  Analytics Engine, dataset `maniflare_events`, for its
  [SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/):

  ```sql
  SELECT
    blob1 AS event,
    SUM(_sample_interval) AS n
  FROM
    maniflare_events
  WHERE
    timestamp > NOW () - INTERVAL '1' DAY
  GROUP BY
    event
  ORDER BY
    n DESC
  ```

- **Emails that keep failing** end up in the `maniflare-email-dlq` queue.
- **Backups:** D1 keeps 30 days of history
  (`pnpm exec wrangler d1 time-travel restore maniflare --timestamp <time>`), and
  `pnpm exec wrangler d1 export maniflare --remote --output backup.sql` writes a
  copy.
- **Deactivating a User** (Admin → User info) signs them out, revokes their
  API keys and keeps them from signing in; their Markets, trades and comments
  stay. It can be reversed.
- **Updating:** pull this repository's changes into your copy and push (or
  `pnpm build && pnpm run deploy`). Migrations are applied before the new code
  deploys.
