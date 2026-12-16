# Self-hosting

An instance is one Cloudflare Worker with its own database and storage, for a
community of up to a few thousand Members. Its Operator deploys it, signs in as
its first Admin, and invites everyone else. Nobody can sign up without an
Invitation.

## Account requirements

- A Cloudflare account with **Workers Paid**, **R2 enabled** and a registered
  `workers.dev` subdomain.
- An active domain in that account using Cloudflare DNS. The domain can be
  different from your Maniflare site's address.

## Deploy in a browser

The browser installer sets up Email Sending, then opens Cloudflare’s native
deploy form. Choose the same Cloudflare account in both screens.

1. Connect Cloudflare and choose a DNS zone. The installer enables Email
   Sending for `maniflare-mail.<zone>`. Cloudflare provisions the sender's DNS.
2. Open Cloudflare deploy when the sender is ready. Paste `EMAIL_FROM` and the
   generated `BETTER_AUTH_SECRET` from the installer. Set
   `INITIAL_ADMIN_EMAILS` to the address you will use to sign in.
3. Use the repository root with `pnpm run build` and `pnpm run deploy`.
   Cloudflare creates your GitHub copy, provisions the Worker resources, and
   connects Workers Builds. The deploy command applies D1 migrations before
   uploading the Worker.

The public installer link is pending a fresh-account deployment pilot.
Use the command-line path below in the meantime.

## Deploy from the command line

Install Node.js 22 and enable the pinned pnpm version with `corepack enable`.
Run these commands from a checkout of the Cloudflare port.

```shell
pnpm install --frozen-lockfile
pnpm exec wrangler login
pnpm exec wrangler email sending enable maniflare-mail.example.com
```

Use an active zone in your account. Wait for Cloudflare to enable Email Sending,
then supply the three runtime secrets in a file that git ignores.

```shell
cat > .dev.vars.production <<EOF
BETTER_AUTH_SECRET=$(openssl rand -hex 32)
INITIAL_ADMIN_EMAILS=you@example.com
EMAIL_FROM=no-reply@maniflare-mail.example.com
EOF
pnpm build
pnpm run deploy --secrets-file .dev.vars.production
rm .dev.vars.production
```

`pnpm run deploy` creates the database on first CLI deployment, applies the
migrations, and deploys. Later deploys are `pnpm build && pnpm run deploy`.
Use `pnpm exec wrangler secret put NAME` to change a secret.

## Deploy on every merge

Workers Builds can deploy each merge to `main`. In the dashboard, open
**Workers & Pages → your Worker → Settings → Build** and connect the
repository with these settings:

| Setting                 | Value                                                           |
| ----------------------- | --------------------------------------------------------------- |
| Production branch       | `main`                                                          |
| Root directory          | `/`                                                             |
| Build command           | `node scripts/generate-production-config.mjs && pnpm run build` |
| Deploy command          | `pnpm run deploy --config .wrangler-production.json`            |
| Non-production branches | Off                                                             |
| Build variable          | `MANIFLARE_PRODUCTION_OVERRIDES` (below)                        |

`MANIFLARE_PRODUCTION_OVERRIDES` is a JSON object with `accountId`,
`hostname`, `databaseId`, `kvNamespaceId` and `mediaBucketName`, an
optional `branding` object ([Branding](#branding)), an optional
`webAnalyticsToken` ([Web Analytics](#web-analytics)) and optional
`analyticsDatasets` ([Running it](#running-it)). The build turns it and
`wrangler.jsonc` into `.wrangler-production.json`.

Workers Builds doesn't wait for GitHub's checks. Require the
`Typecheck, Lint, Format, Test & Build` check on `main`, with branches kept
up to date before merging, so only a tested combination merges and deploys.
That check passes only when `Core verification` has passed and, for a pull
request that adds a migration, so has `Rehearse D1 upgrade`.

Each deploy tags the Worker version with its commit. To see which commit is
live, ask the instance:

```shell
curl -s https://markets.example.com/api/health
# {"ok":true,"version":{"id":"…","tag":"0123456789ab"}}
```

## Rehearsing a D1 migration

Migration pull requests run a local upgrade from the base commit with
synthetic data. To reproduce the check, build the candidate with
`pnpm build` and run `pnpm check:d1-upgrade --base <base-commit>`. The
rehearsal builds the previous Worker, applies the pending migrations with
Wrangler, and then runs the previous and candidate Workers against copies of
the upgraded database.

For each new SQL migration, add a module with the same basename in
`scripts/migration-fixtures/`. Its `seed({ sample, query })` function sets up
rows affected by the migration and its `verify({ sample, phase, query })`
function checks the resulting data. An optional
`smoke({ sample, phase, client })` function can exercise affected API reads
and writes. The smoke functions receive either the `previous` or the
`candidate` phase. Use the sample Member IDs and market ID to link new rows to
records already created through the Worker.

## Rolling back after a D1 migration

A [Worker version rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)
keeps the current D1 schema and data. Compare the health endpoint's commit tag
with the Cloudflare deployment history. Before rolling back, record the exact
Worker version ID, its commit, and the local D1 checks that show it can serve
the current schema.

After migration `0026_drop_users_name.sql`, choose a version containing
[PR #116](https://github.com/hbmartin/maniflare/pull/116) and verify onboarding,
market holders search, and balance history against a local D1 database with
0026 applied. If no deployed version qualifies, recover by publishing a
compatible Worker from an approved PR through the normal deployment process.

Before a future column drop or other incompatible schema change, release a
compatibility Worker first. Test that exact version against both the current
and proposed schemas using the affected reads and writes. Verify that it serves
production and record its version ID and tag in the migration PR before
merging. Migrations apply before the Worker upload, so that version must work
through the migration even if the upload fails.

## Updating an instance without a sender

An instance deployed before `EMAIL_FROM` was required keeps writing sign-in
codes and most emails to its logs after an update. Open the Worker in the
dashboard and choose **Observability**. Those lines carry
`"warning": "EMAIL_FROM is not set"`. Anyone with access to the Worker's logs,
including through the [Metadata Read-Only role](https://developers.cloudflare.com/workers/authorization/workers/#workers-roles),
can read live sign-in codes and the links that carry them. Treat
access to these logs as access to sign-in credentials.
Market movement digests aren't sent without a sender. Each member's latest
digest waits up to 3 days, and the first daily run (13:00 instance time) after
`EMAIL_FROM` is set sends it.

To send email, enable Email
Sending on a domain in the account
(`pnpm exec wrangler email sending enable maniflare-mail.example.com`). Then,
in the dashboard, open the Worker's **Settings → Variables and Secrets**, edit
`EMAIL_FROM`, change its type to **Secret** and enter an address on that
domain, such as `no-reply@maniflare-mail.example.com`. If an update's deploy
stops because `EMAIL_FROM` has not been set, add it there the same way, then
retry the build.

## First sign-in

1. If you use a custom domain, first [verify the redirect](#verify-the-redirect).
   Open your custom domain or the deployed `workers.dev` address.
2. Enter an address on the `INITIAL_ADMIN_EMAILS` list and use the link or the
   code sent to your inbox. When you open the link in another browser, confirm
   the displayed account on the sign-in page.
3. Pick a username. You can invite Members from **Admin → Invitations**.

With a configured sender, sign-in codes and invitations are sent immediately.
Notification emails go through the email queue and are retried before they
reach its dead-letter queue.

## Custom domain

Set up the HTTP-to-HTTPS redirect at Cloudflare's edge before deploying the
custom domain. Cloudflare can serve static files before the Worker runs, so
the edge redirect covers both pages and assets.

- If every proxied hostname in the zone should use HTTPS and a `301` redirect
  meets your needs, turn on **Always Use HTTPS** under **SSL/TLS → Edge
  Certificates**. [Cloudflare's zone settings](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/)
- If other hostnames still need HTTP or clients rely on preserving POST
  requests, use a hostname-scoped Single Redirect. In the zone's **Rules**
  overview, choose **Create rule → Redirect Rule** and select **Wildcard
  pattern**. Set the request URL to `http://markets.example.com/*` and the
  target URL to `https://markets.example.com/${1}`. Select `308`, enable
  **Preserve query string**, and deploy the rule.
  [Cloudflare's redirect settings](https://developers.cloudflare.com/rules/url-forwarding/single-redirects/settings/)

Point API clients directly at the HTTPS URL. Some clients turn a POST into a
GET and drop the request body after a `301`. A `308` preserves the method and
body. [HTTP redirect semantics](https://www.rfc-editor.org/rfc/rfc9110.html#section-15.4.2)

Once the edge redirect is configured, add the route in `wrangler.jsonc` and
deploy. For a new hostname, wait for Cloudflare to provision DNS and issue
its certificate, then verify the redirect before sharing the URL or signing in.

```jsonc
"routes": [{ "pattern": "markets.example.com", "custom_domain": true }]
```

### Verify the redirect

Replace `markets.example.com` with your custom hostname and check one static
asset and one page. Run the checks before and after upgrading an instance
that uses a custom domain.

```shell
curl -sSI --max-time 15 'http://markets.example.com/favicon.ico'
curl -sSI --max-time 15 'http://markets.example.com/sign-in?redirect-check=1'
curl -sSI --max-time 15 'https://markets.example.com/favicon.ico'
curl -sSI --max-time 15 'https://markets.example.com/sign-in?redirect-check=1'
```

Each HTTP response should show the status you configured (`301` or `308`) and
a `Location` header with `https://` and the same hostname, path, and query
string. The HTTPS requests should both return `200`. If any check fails, fix
the edge rule or resolve the DNS or certificate issue before proceeding.

## Settings

| Name                      | Kind             | What it does                                                                                                                                                                                                                             |
| ------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`      | secret, required | Signs sessions. Changing it signs everyone out.                                                                                                                                                                                          |
| `INITIAL_ADMIN_EMAILS`    | secret, required | Comma-separated addresses that sign in as Admins without an Invitation.                                                                                                                                                                  |
| `INSTANCE_NAME`           | var              | The name in the header, page titles and emails. Default `Maniflare`.                                                                                                                                                                     |
| `INSTANCE_TIMEZONE`       | var              | An IANA timezone: when a day starts for streaks, quests, free loans and the daily puzzle, and the clock daily jobs keep. Default `America/Los_Angeles`.                                                                                  |
| `EMAIL_FROM`              | secret, required | The address emails come from, on the account’s Email Sending domain. Without it, sign-in codes and most emails are written to the Worker's logs.                                                                                         |
| `INSTANCE_URL`            | var, recommended | The address links in scheduled jobs' emails use. Without it, the address a signed-in member's browser last used, which is right once members use one address. Set it if the Worker answers on several (a custom domain and workers.dev). |
| `UMAMI_WEBSITE_ID`        | var, optional    | Turns on Umami pageview analytics.                                                                                                                                                                                                       |
| `WEB_ANALYTICS_TOKEN`     | var, optional    | Turns on Cloudflare Web Analytics: pageviews and Core Web Vitals, without cookies. The site's token, 32 hex digits ([Web Analytics](#web-analytics)).                                                                                    |
| `GIPHY_KEY`               | secret, optional | Turns on GIF search in the editor.                                                                                                                                                                                                       |
| `UNSUBSCRIBE_SIGNING_KEY` | secret, optional | Signs unsubscribe links. Without it they are signed with a key derived from `BETTER_AUTH_SECRET`.                                                                                                                                        |
| `EMAIL_DELIVERY`          | local override   | The local dev and test commands set `log` to write email to Wrangler’s output.                                                                                                                                                           |

### Branding

Set any of these Worker variables under `vars` in `wrangler.jsonc`. Each
setting falls back to the instance's default when empty or omitted.

| Variable                | Value                                                                        |
| ----------------------- | ---------------------------------------------------------------------------- |
| `INSTANCE_NAME`         | Display name for the site and emails.                                        |
| `INSTANCE_DESCRIPTION`  | Default page and link-preview description. Individual pages can override it. |
| `INSTANCE_LOGO_FILE`    | PNG or WebP filename for sign-in, onboarding and navigation.                 |
| `INSTANCE_FAVICON_FILE` | PNG or ICO filename for the browser tab.                                     |
| `INSTANCE_ACCENT_COLOR` | Six-digit hex color such as `#006c67`.                                       |

The site derives light and dark shades from the accent. Emails use the light
palette for the header, links and buttons.

Upload the files to the R2 bucket bound as `MEDIA`. For a file at
`branding/community.png`, set the corresponding variable to `community.png`.
Filenames start with a letter or number and can contain letters, numbers,
periods, dashes, and underscores. The Worker serves the selected files at
`/media/branding/logo` and `/media/branding/favicon`, including on the signed-out
page. Keep the bucket private. To replace an image without changing the Worker
configuration, upload its replacement to the same object key and reload the page.

For the production build that generates its Wrangler config from
`MANIFLARE_PRODUCTION_OVERRIDES`, put the desired Worker variable names and
string values in the optional `branding` object. These values take precedence
over `wrangler.jsonc`. To restore the defaults, remove the overrides from
your deployment configuration and redeploy.

### Web Analytics

Cloudflare Web Analytics counts pageviews and Core Web Vitals without
cookies, beside Umami if that's on too. The Worker loads both on every page
but sign-in, onboarding and Mana Links, whose addresses carry a sign-in code
or a claim's secret, and loads those pages as documents of their own, which
the trackers never see.

1. In the Cloudflare dashboard, open **Web Analytics** and add a site for the
   instance's hostname. Choose the manual JavaScript snippet, not automatic
   setup, and copy the `token` from it.
2. Set `WEB_ANALYTICS_TOKEN` to that token: in `wrangler.jsonc` `vars`, or as
   `webAnalyticsToken` in `MANIFLARE_PRODUCTION_OVERRIDES`. Redeploy.
3. If the hostname is a proxied zone, check that the site's automatic setup is
   off (**Web Analytics → Manage site**). Automatic setup injects a second
   beacon into every page, sign-in and Mana Links included.

To keep Cloudflare's EEA, UK and Switzerland exclusion with the manual beacon,
set `WEB_ANALYTICS_EXCLUDE_EEA_UK_CH` to the string `"true"` in `wrangler.jsonc`
`vars`, or set `webAnalyticsExcludeEeaUkCh` to the JSON boolean `true` in
`MANIFLARE_PRODUCTION_OVERRIDES`. The app uses Cloudflare's request country and
skips the beacon when that country is unavailable.

The figures are in the dashboard's **Web Analytics**; Admin → Analytics links
there.

### Review past analytics for Manalink URLs

If a previous release could have recorded redeemable Manalink URLs, the
Operator checks which trackers and datasets were active during that period.
Use aggregate counts in Analytics Engine and the enabled tracker dashboards
to scope the exposure. Keep URLs, slugs, and exports containing them in
restricted Operator systems.

For confirmed exposure, check whether affected links can still be redeemed.
Get Operator approval for scoped expiry of those links before replacing them
through the usual creation flow. Record the affected time window and the
actions taken without copying any claim URL into a ticket or log. Existing
Analytics Engine records age out after
[three months](https://developers.cloudflare.com/analytics/analytics-engine/limits/#data-retention).

## Running it

- **Scheduled jobs** run from a cron trigger every minute; the long ones run
  as Workflows. **Admin → Scheduled jobs** shows each job's last run and
  failure and can run one now.
- **Stats:** **Admin → Stats** counts Members, trades, Markets and comments over
  the last day, week and month.
- **Analytics:** **Admin → Analytics** shows what Workers Analytics Engine
  recorded over the last day, week or month: members' activity and events,
  each API endpoint's and page's traffic, errors and latency, each scheduled
  job's runs, each email's outcomes and live-update totals. Admin → User info
  links to one Member's. It reads them through the `ANALYTICS_SQL` binding,
  which needs nothing set and works only when deployed
  ([ADR 0007](./adr/0007-analytics.md)). Events are in the dataset
  `maniflare_events`, and the measurements in `maniflare_metrics`. An
  instance that shares its Cloudflare account with another names its own
  through `analyticsDatasets` in `MANIFLARE_PRODUCTION_OVERRIDES`
  (`{"events": "…_events", "metrics": "…_metrics"}`, lowercase letters, digits
  and underscores). For command-line and Deploy to Cloudflare installs, set
  the `ANALYTICS` and `METRICS` dataset bindings and their corresponding
  `ANALYTICS_EVENTS_DATASET` and `ANALYTICS_METRICS_DATASET` vars together in
  the instance's `wrangler.jsonc`. If instances already share a dataset pair,
  use fresh pairs for the cutover and restrict the mixed history to the
  Operator. Each new pair starts collecting its own history on deployment.
  The datasets can be read with the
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

  ```sql
  -- The slowest endpoints today: blob1 is the kind, blob2 the name, double1
  -- the duration in ms.
  SELECT
    blob2 AS endpoint,
    SUM(_sample_interval) AS requests,
    quantileExactWeighted (0.95) (double1, _sample_interval) AS p95_ms
  FROM
    maniflare_metrics
  WHERE
    blob1 = 'api'
    AND timestamp > NOW () - INTERVAL '1' DAY
  GROUP BY
    endpoint
  ORDER BY
    p95_ms DESC
  ```

- **Emails that keep failing** end up in the `maniflare-email-dlq` queue.
  When replaying an ordinary email by hand, clear `previousAttempts`,
  `settleOnly`, `settlementSource`, and `claimSourceMessageIds` to give it a
  fresh retry budget. Keep any `deliveryId`, `firstQueuedAt`, and `claimToken`
  fields so the consumer can recognize and recover the original delivery.
  An email is eligible to send for 14 days after its `firstQueuedAt`. To
  replay an older one, set `firstQueuedAt` to the current time. Check whether
  the original was sent before replaying. Once its claim is deleted, the
  consumer can send a duplicate. A replay that successfully takes a claim
  keeps that claim for 15 days from the refreshed `firstQueuedAt`.
  If the log shows `Could not repair queued email claim; it may not be sent`,
  that attempt did not send the email and its claim may still be sealed.
  Use the `claimToken` from the matching log entry when replaying that email.
  If the dead-lettered body lacks `deliveryId`, copy it from the same log
  entry so the replay looks up the original delivery's claim.
  A dead letter logged as `Queued email outcome unknown to its own retry` or
  `Queued email outcome unknown for a legacy claim` was found by a retry or
  settlement check whose own earlier attempt may have sealed its claim. If a
  matching repair-failure log records a token for that claim, replay with it
  as described above. Otherwise, the email may have gone out. A replay
  without a matching token is dropped while the claim remains sealed. If you
  confirm the original didn't arrive and have no matching token, delete the
  sealed claim before replaying.

  `pnpm exec wrangler d1 execute maniflare --remote --command "delete from queued_email_deliveries where id = '<deliveryId>'"`.

  The log `Unreadable queued email; sending it to the dead-letter queue`
  marks an attempt to republish the decoded body. The dashboard previews text
  and JSON, such as a job with a misspelled `template`. The consumer uses
  `bytes` for raw byte messages and V8 for values that need structured
  cloning, such as strings with lone surrogates or sliced typed arrays.
  It prefers lossless text or JSON up to 127,900 bytes, reserving about 100
  bytes of queue metadata. Above that threshold, it starts with whichever
  lossless encoding looks smaller. After a confirmed size rejection, it tries
  one alternate if that encoding could fit within the 128,000-byte limit
  and at least 10 seconds remain in the 30-second publish budget. If the
  consumer cannot publish the body, it requests a native retry. A publish
  logged with `QueuePublishTimeoutError` may still have gone through, so the
  dead-letter queue can hold more than one copy of a message. When retries are
  exhausted, Cloudflare forwards the original message, still in the
  producer's encoding, to the configured dead-letter queue. Raw bytes and V8
  bodies appear as Base64.
  Decode raw bytes directly from Base64. Reading V8 bodies takes a Worker that
  consumes `maniflare-email-dlq`, which this repo doesn't configure. That
  consumer receives every dead letter, and each one it acknowledges, including
  by returning without error, is deleted from the queue and can no longer be
  inspected or replayed there. Have the consumer await a lossless archive write
  before acknowledging each message, and retry the message if archiving fails.
  Give that consumer a `max_retries` above the default of 3 and a
  `dead_letter_queue` of its own: without one, a message that runs out of
  retries is deleted. If it publishes to a separate archive queue, explicitly
  choose an encoding that preserves the body, such as V8 for a map or an array
  with named properties. The archive queue has the same 128 KB limit. For
  large strings, choose the smaller lossless encoding and leave room for
  serialization overhead and queue metadata. Direct UTF-8 text replaces lone
  surrogates, so use V8 for strings containing them. Inspect the archived body
  and rebuild a valid email job before replaying it.

- **Backups:** D1 keeps 30 days of history
  (`pnpm exec wrangler d1 time-travel restore maniflare --timestamp <time>`), and
  `pnpm exec wrangler d1 export maniflare --remote --output backup.sql` writes a
  copy.
- **Deactivating a Member** (Admin → User info) signs them out, revokes their
  API keys and keeps them from signing in; their Markets, trades and comments
  stay. It can be reversed.
- **Updating** an instance with a custom domain starts with
  [verifying the redirect](#verify-the-redirect) before you push to Workers
  Builds or deploy from the command line. Pull this repository's changes into
  your copy and push, or run `pnpm build && pnpm run deploy`. Migrations are
  applied before the new code deploys. For a custom domain, check the redirect
  again after deployment.
