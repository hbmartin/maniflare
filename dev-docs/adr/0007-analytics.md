# Analytics: Workers Analytics Engine for how it runs, Web Analytics for pageviews

The Worker writes two Workers Analytics Engine datasets, and **Admins** read them on **Admin → Analytics**:

- `maniflare_events` (binding `ANALYTICS`): what members do, from `track()` in the browser and `trackPublicEvent` on the server. One data point per event. The index is the event name, and the blobs are name, User id, market id, and other properties as JSON (`EVENT_COLUMNS` in `backend/shared/src/analytics.ts`).
- `maniflare_metrics` (binding `METRICS`): how the service runs. One data point per API request, page render, scheduled job run, email delivery and realtime socket event. The index is `kind:name`. The blobs are kind, name, outcome, User id, source, colo, country and Worker version tag. The doubles are duration in ms, count, cold start (0 or 1) and HTTP status (`METRIC_COLUMNS` in `backend/shared/src/metrics.ts`).

| Kind       | Name                                                            | Outcome                                                                                                                                   | Source                                    |
| ---------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `api`      | the endpoint, or the route with its tokens replaced by `:param` | the status                                                                                                                                | `browser`, `page` (in-process) or `key`   |
| `page`     | the Next.js route pattern, like `/[username]/[contractSlug]`    | the status                                                                                                                                | `document`, or `data` for `/_next/data/…` |
| `job`      | the job                                                         | `done`, `failed`, `deferred` or `busy`                                                                                                    | `workflow` or `inline`                    |
| `email`    | the template, or `movement-digest`                              | `sent`, `logged`, `retried`, `dead-lettered`, `refused`, `unknown`, `expired` or `duplicate`; a digest's `waiting`, `settled` or `failed` | -                                         |
| `realtime` | `connect`, `subscribe`, `close`, `broadcast` or `sweep`         | `accepted`, `refused`, `ok`, `over-limit`, `closed`, `sent` or `open`                                                                     | -                                         |

**Admin → Analytics** reads both through the Analytics SQL binding (`ANALYTICS_SQL`), so it needs no API token. It shows activity over the last day, week or month, the top events, each endpoint's and page's requests, error shares and latency, each job's runs, each email's outcomes, and realtime totals. `?user=<id>`, linked from Admin → User info, narrows it to one **User**.

The Worker also loads Cloudflare Web Analytics' beacon when `WEB_ANALYTICS_TOKEN` is set, for pageviews and Core Web Vitals without cookies. They stay in the Cloudflare dashboard. Umami stays too, behind `UMAMI_WEBSITE_ID`.

## Considered Options

- **Adding the measurements to `maniflare_events`.** A member's events would share a dataset, and its layout, with every request the Worker serves, and the SQL already in the docs would change.
- **The Analytics Engine SQL REST API with an API token.** It needs a secret with account-wide Analytics Read. The binding needs only the deployed Worker.
- **Charts from D1.** Admin → Stats already counts rows. Requests, latency, jobs and emails aren't rows, and writing them to D1 would add a write to every request.
- **Replacing Umami with Web Analytics.** The Operator kept both: Umami's reports stay where they are, and Web Analytics adds Core Web Vitals without cookies.

## Consequences

- **Privacy:** both datasets stay in the **Operator**'s Cloudflare account, for Analytics Engine's 3 months. A metric holds a User id, the Cloudflare colo and country, and no email address, name, IP address or text. Page routes are patterns, and API paths that aren't endpoints have their tokens replaced, so a sign-in or reset link never reaches a data point. Events keep what their `track()` call sends, as before.
- **Web Analytics stays off the sign-in pages.** It follows client-side navigations, and a sign-in link carries its credentials in the fragment, which Cloudflare's docs don't say is dropped. Signing out reloads the page, so a beacon loaded earlier never runs there. The Operator turns off the zone's automatic setup, which would inject a second beacon on every page, sign-in included.
- **Sampling:** Analytics Engine samples heavy traffic and records each point's weight in `sampleInterval`. Through the binding, `count()` and `sum()` aren't weighted, so every query sums `sampleInterval`, weights sums and uses `quantileExactWeighted`. The binding also refuses `max()` on sampled data (use `argMax(x, x)`), and refuses `ORDER BY` on a column renamed in the `SELECT`: such lists are sorted in the Worker. Tables are named `events.analyticsEngine."<dataset>"`.
- **Local development and tests run without it.** The SQL binding has no local simulator, so `wrangler dev`, the e2e server and the Worker tests run with `--local` (or `remoteBindings: false`), and Admin → Analytics says it's unavailable there. The datasets themselves are local.
- **Volume:** each API request writes one point, and a page render writes its own plus one per in-process API call. A request writes well under the 250 points an invocation allows.
