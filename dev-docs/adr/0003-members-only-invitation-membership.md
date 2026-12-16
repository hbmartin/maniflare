# Members-only instance with Invitation-only membership

Every page, API route and websocket requires a session; only sign-in is public. There is no self-service sign-up: an **Admin** creates an **Invitation** for an email address, and the invitee signs in and picks a username. The invitation email has a single-use sign-in link that expires after 24 hours. Opening it asks the invitee to confirm before it signs them in, so a mail scanner that opens links can't use it up or keep a session, and a forwarded link doesn't sign in whoever opens it. Invitees can also request an emailed one-time code. The **Operator** bootstraps the first Admins through `INITIAL_ADMIN_EMAILS`. This removes public-API abuse, SEO, unauthenticated websockets, most visibility rules on reads, and all anti-abuse machinery for sign-ups.

## Consequences

- Sign-in depends on email, and Cloudflare Email Service only sends from a domain on Cloudflare DNS. So a new instance gets a sender before its first deploy (from the installer, or `wrangler email sending enable` on the command line), and `EMAIL_FROM` is required. An instance without it, like one deployed before it was required, writes live sign-in codes and invitation links to Workers Logs. Treat access to those logs as access to sign-in credentials.
- The API schema (`common/src/api/schema.ts`) carries no auth or cache flags: every endpoint gets the signed-in Member, `createuser` an invitee, and every response is `Cache-Control: private, no-store`. Upstream's `authed`, `cache` and `preferAuth` were removed.
- A **Deactivation** takes effect at once: every API request reads the Member's status from D1, not from the session KV caches. Their sessions and API keys are deleted, from KV too, and their open websockets are closed.
- Unlisted markets remain, for members: one is open to anyone with its link, but listings of another member's activity (their follows, likes, orders, comments, txns) leave it out.
- Social-preview images and market embeds are not offered, since they would leak content past the members-only boundary.
- ADR 0006 lets Admins open inviting to Mods and Members, directly or through Nominations they approve.
