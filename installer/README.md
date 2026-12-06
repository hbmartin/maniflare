# Browser deployment installer

The setup Worker runs separately from the app. It enables a sender on a
Cloudflare zone and hands the operator to the native Workers Builds form.

## Local verification

Run `pnpm run typecheck:installer` and `pnpm run test:installer` from the
repository root. The tests use workerd, a real setup-session Durable Object,
and mocked Cloudflare OAuth and Email Sending responses. They make no
Cloudflare API calls.

## Host the installer

1. Pick a maintainer-controlled HTTPS hostname and add a Worker custom domain
   for it in this directory’s Wrangler config. Set `INSTALLER_ORIGIN` to that
   exact HTTPS origin with no trailing slash.
2. In Cloudflare, register an OAuth client with authorization code only,
   `client_secret_post`, and callback `<INSTALLER_ORIGIN>/cloudflare/callback`.
   Select the Zone Read and Email Sending Write scopes
   (`zone.read` and `email-sending.write`). Verify the client domain
   and promote the client to public for a cross-account pilot.
3. Set `CLOUDFLARE_CLIENT_ID` in the installer config. Point
   `DEPLOY_REPOSITORY` at the public pilot repository whose default branch
   contains the release candidate. That repo must contain the application
   Wrangler config at its root.
4. Deploy the installer from the repo root with
   `pnpm exec wrangler deploy --config installer/wrangler.jsonc --secrets-file <file>`.
   Use an ignored dotenv file containing `CLOUDFLARE_CLIENT_SECRET`.

The setup Worker checks OAuth state and uses PKCE. It drops the access token
when setup finishes or the session expires. Enter the admin inbox directly in
Cloudflare's deploy form. The setup page generates the app signing secret in
the browser.

## Release pilot

Start with a billing-ready Cloudflare account with Workers Paid, R2, a
`workers.dev` subdomain, and an active DNS zone with Email Sending off. Use two
test inboxes you control.

- Open the installer, authorize that account, choose the zone, and confirm that
  the sender becomes enabled and any existing sender is reused. Confirm sender
  discovery on a zone with a paginated list where available. In Cloudflare’s
  native form choose that same account.
- Confirm the build token applies the remote D1 migrations without a manual token
  change. Confirm the Worker URL loads and the admin sign-in code, an invitation
  and an invited member’s sign-in code arrive in the inboxes.
- Create a market, trade, then push a test change to the copy. Check that
  Workers Builds redeploys and that the active session, market, trade, and email
  still work.
- Inspect the deployed installer's OAuth callback error logs and confirm that
  request metadata omits query strings.

After the pilot passes, point the hosted installer's `DEPLOY_REPOSITORY` at
the canonical repository and add the browser installer link to Quickstart in
the root README. Verify the public link.
