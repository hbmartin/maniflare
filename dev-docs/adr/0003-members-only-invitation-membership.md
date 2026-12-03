# Members-only instance with Invitation-only membership

Every page, API route and websocket requires a session; only sign-in is public. There is no self-service sign-up: an **Admin** creates an **Invitation** for an email address, and the invitee signs in with an emailed one-time code and picks a username. The **Operator** bootstraps the first Admins through `INITIAL_ADMIN_EMAILS`. This removes public-API abuse, SEO, unauthenticated websockets, visibility rules on reads, and all anti-abuse machinery for sign-ups.

## Consequences

- Sign-in depends on email, and Cloudflare Email Service only sends from a domain on Cloudflare DNS. A fresh deploy needs a custom domain; until then, with `EMAIL_FROM` unset (or `EMAIL_DELIVERY=log`), codes are written to Workers Logs, which only the Operator can read.
- Sessions are cached in KV, so a **Deactivation** can take about a minute to end an existing session everywhere. Every write re-checks the User's status in D1, so a stale session cannot move Mana.
- Social-preview images and market embeds are not offered, since they would leak content past the members-only boundary.
