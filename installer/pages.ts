import { senderDomain, type Zone } from './cloudflare'
import type { SenderSelection } from './setup-session'

export const pageHeaders = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; form-action 'self' https://dash.cloudflare.com; base-uri 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
  // Not `no-referrer`: under it browsers send `Origin: null` on the
  // installer's own form posts, which the origin check refuses. This still
  // sends no referrer to Cloudflare or any other site.
  'Referrer-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
}

const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')

function page(title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)} · Maniflare</title>
  <link rel="stylesheet" href="/setup.css">
</head>
<body>
  <main>
    <p class="brand">Maniflare</p>
    <h1>${escape(title)}</h1>
    ${body}
  </main>
</body>
</html>`,
    {
      status,
      headers: { ...pageHeaders, 'Content-Type': 'text/html; charset=utf-8' },
    }
  )
}

export function startPage() {
  return page(
    'Deploy Maniflare',
    `<p>Set up a sender for sign-in emails and invitations, then deploy Maniflare with Cloudflare Workers Builds.</p>
    <p>Have a <a href="https://developers.cloudflare.com/workers/platform/pricing/">Workers Paid</a> account with
    <a href="https://developers.cloudflare.com/r2/get-started/">R2 enabled</a>, a
    <a href="https://developers.cloudflare.com/workers/configuration/routing/workers-dev/">workers.dev subdomain</a>,
    and an active domain that uses Cloudflare DNS.</p>
    <form method="post" action="/start">
      <button>Connect Cloudflare</button>
    </form>`
  )
}

export function zonePage(zones: Zone[]) {
  if (!zones.length) {
    return problem(
      'No active domains found',
      'Add a domain to Cloudflare DNS or authorize an account that has an active domain.',
      400
    )
  }
  const options = zones
    .map(
      (zone) =>
        `<option value="${escape(zone.id)}">${escape(
          zone.name + ' · ' + zone.account.name
        )}</option>`
    )
    .join('')
  return page(
    'Choose a sending domain',
    `<p>Maniflare will use a dedicated <code>maniflare-mail</code> subdomain. Cloudflare configures the DNS records for Email Sending.</p>
    <form method="post" action="/sender">
      <input type="hidden" name="action" value="select">
      <label for="zone">Cloudflare DNS zone</label>
      <select name="zone" id="zone" required><option value="">Select a domain</option>${options}</select>
      <label class="check"><input type="checkbox" name="confirm" value="yes" required>
      This account has Workers Paid, R2, and a workers.dev subdomain.</label>
      <button>Set up Email Sending</button>
    </form>`
  )
}

export function pendingPage({ id, zone, failure }: SenderSelection) {
  const domain = escape(senderDomain(zone))
  const message =
    failure === 403
      ? `Cloudflare denied access to Email Sending for <code>${domain}</code>. You can <a href="/">reconnect Cloudflare</a> with sending permissions.`
      : failure
      ? `Cloudflare could not finish setting up <code>${domain}</code>.`
      : `Cloudflare has yet to enable sending for <code>${domain}</code>. DNS setup can take several minutes.`
  return page(
    failure ? 'Email Sending setup failed' : 'Waiting for Email Sending',
    `<p>${message}</p>
    <form method="post" action="/sender">
      <input type="hidden" name="selectionId" value="${escape(id)}">
      <button name="action" value="check">Check again</button>
      <button name="action" value="change">Choose another domain</button>
    </form>
    <p><a href="https://dash.cloudflare.com/${escape(
      zone.account.id
    )}/email-service">Open Cloudflare Email Service</a></p>`,
    failure
  )
}

export function handoffPage(zone: Zone, deployUrl: URL) {
  const from = 'no-reply@' + senderDomain(zone)
  return page(
    'Continue to Cloudflare',
    `<p>Email Sending is enabled. Open Cloudflare in a new tab, choose <strong>${escape(
      zone.account.name
    )}</strong>, and use these settings in the deploy form.</p>
    <dl>
      <dt><label for="sender">EMAIL_FROM</label></dt>
      <dd><input id="sender" type="text" readonly value="${escape(from)}"></dd>
      <dt><label for="session-secret">BETTER_AUTH_SECRET</label></dt>
      <dd><input id="session-secret" type="text" readonly autocomplete="off"></dd>
      <dt>INITIAL_ADMIN_EMAILS</dt>
      <dd>Enter the email address you will use to sign in.</dd>
    </dl>
    <noscript><p>Generate a random value of at least 32 characters for BETTER_AUTH_SECRET.</p></noscript>
    <a class="button" href="${escape(
      deployUrl.toString()
    )}" target="_blank" rel="noopener noreferrer">Open Cloudflare deploy</a>
    <p>When the build finishes, open your Worker URL and request your first sign-in code.</p>
    <script src="/setup.js" defer></script>`
  )
}

export function problem(
  title: string,
  message: string,
  status: number,
  next = { href: '/', label: 'Start again' }
) {
  return page(
    title,
    `<p>${escape(message)}</p><p><a href="${escape(next.href)}">${escape(
      next.label
    )}</a></p>`,
    status
  )
}

export const setupScript = `
  const input = document.getElementById('session-secret')
  input.value = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
`

export const stylesheet = `
  :root { color-scheme: light; font: 16px/1.6 system-ui, sans-serif; color: #1d2235; background: #f4f5fa; }
  body { margin: 0; padding: clamp(1rem, 6vw, 4rem); }
  main { max-width: 34rem; margin: 0 auto; padding: clamp(1.25rem, 5vw, 2.75rem); background: white; border: 1px solid #daddec; border-radius: 1rem; }
  .brand { margin: 0 0 .5rem; color: #4338a0; font-weight: 700; }
  h1 { margin: 0 0 1rem; line-height: 1.15; font-size: clamp(1.8rem, 5.5vw, 2.45rem); }
  a { color: #4338a0; }
  form, dl { margin: 1.5rem 0; }
  label, dt { font-weight: 650; }
  dd { margin: 0 0 1rem; }
  select, input[type=text] { box-sizing: border-box; width: 100%; padding: .6rem; border: 1px solid #969cb2; border-radius: .35rem; background: white; color: inherit; font: inherit; }
  input[type=text] { font: inherit; font-family: ui-monospace, monospace; }
  .check { display: flex; align-items: start; gap: .55rem; margin: 1rem 0; font-weight: 400; }
  .check input { margin: .4rem 0 0; }
  button, .button { display: inline-block; padding: .6rem 1rem; border: none; border-radius: .4rem; background: #4338a0; color: white; font: inherit; font-weight: 650; text-decoration: none; cursor: pointer; }
  button:hover, .button:hover { background: #342b80; }
  :focus-visible { outline: .15rem solid #4338a0; outline-offset: .2rem; }
  code { overflow-wrap: anywhere; }
`
