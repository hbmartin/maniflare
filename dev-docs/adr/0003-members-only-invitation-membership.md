# Members-only instance with Invitation-only membership

Every page, API route and websocket requires a session; only sign-in is public. There is no self-service sign-up: an **Admin** creates an **Invitation** for an email address, and the invitee signs in with an emailed one-time code and picks a username. The **Operator** bootstraps the first Admins through `INITIAL_ADMIN_EMAILS`. This removes public-API abuse, SEO, unauthenticated websockets, most visibility rules on reads, and all anti-abuse machinery for sign-ups.

## Consequences

- Sign-in depends on email. Before deploying, enable Cloudflare Email Sending on a domain in the account and set `EMAIL_FROM` to an address on that domain. Local development and tests explicitly use `EMAIL_DELIVERY=log`.
- A **Deactivation** takes effect at once: every API request reads the User's status from D1, not from the session KV caches. Their sessions and API keys are deleted, from KV too, and their open websockets are closed.
- Unlisted markets remain, for members: one is open to anyone with its link, but listings of another member's activity (their follows, likes, orders, comments, txns) leave it out.
- Social-preview images and market embeds are not offered, since they would leak content past the members-only boundary.
