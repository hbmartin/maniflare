import { getPrivateUser } from 'shared/utils'
import { PrivateUser } from 'common/user'
import { instanceUrl } from 'common/instance-origin'
import { NOTIFICATION_DESCRIPTIONS } from 'common/notification'
import {
  getSavedNotificationDestinations,
  notification_preference,
} from 'common/user-notification-preferences'
import { trackPublicEvent } from 'shared/analytics'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updatePrivateUser } from 'shared/supabase/users'
import {
  getNotificationSettingsUrl,
  getUnsubscribeUrl,
  verifyUnsubscribe,
} from 'shared/unsubscribe-links'
import { tryGetContext } from 'shared/runtime/context'

const instanceName = () =>
  tryGetContext()?.env.INSTANCE_NAME?.trim() || 'Maniflare'

// GET (the link in an email) shows a confirmation page; POST to the same URL
// makes the change. Link scanners that prefetch email links only GET, and a
// POST to the link with the params in the query string is also the RFC 8058
// one-click form. Only a correctly signed link changes anything; any other
// link points to the notification settings page.
export const unsubscribe = async (req: Request): Promise<Response> => {
  const query = new URL(req.url).searchParams
  const id = query.get('id')
  const type = query.get('type')
  const sig = query.get('sig') ?? undefined
  if (!id || !type)
    return text('Empty or invalid id or subscription type parameter.', 400)
  if (!Object.prototype.hasOwnProperty.call(NOTIFICATION_DESCRIPTIONS, type))
    return text('Invalid subscription type parameter.', 400)
  const notificationSubscriptionType = type as notification_preference
  const description = NOTIFICATION_DESCRIPTIONS[notificationSubscriptionType]

  if (!verifyUnsubscribe(id, type, sig)) {
    return html(
      page(
        `<p>This link can't change your email settings. You can turn off
        <b>${escapeHtml(description.detailed)}</b> emails, or all emails, on
        your notification settings page.</p>
        <p><a href="${escapeHtml(
          getNotificationSettingsUrl(type)
        )}">Manage notification settings</a></p>`
      )
    )
  }

  const optOutAllType: notification_preference = 'opt_out_all'
  const wantsToOptOutAll = notificationSubscriptionType === optOutAllType
  const thisUrl = getUnsubscribeUrl(id, notificationSubscriptionType)

  if (req.method !== 'POST') {
    const what = wantsToOptOutAll
      ? `all non-essential emails from ${escapeHtml(instanceName())}`
      : `emails about: <b>${escapeHtml(description.detailed)}</b>`
    return html(
      page(
        `<p>Unsubscribe from ${what}?</p>
        <form method="post" action="${escapeHtml(thisUrl)}">
          <button type="submit">Unsubscribe</button>
        </form>`
      )
    )
  }

  const user = await getPrivateUser(id)

  if (!user) {
    return html(page(`<p>This account is not subscribed to these emails.</p>`))
  }

  const previousDestinations = [
    ...getSavedNotificationDestinations(
      user.notificationPreferences,
      notificationSubscriptionType
    ),
  ]

  let newDestinations = previousDestinations
  if (wantsToOptOutAll) newDestinations.push('email')
  else
    newDestinations = previousDestinations.filter(
      (destination) => destination !== 'email'
    )

  const update: Partial<PrivateUser> = {
    notificationPreferences: {
      ...user.notificationPreferences,
      [notificationSubscriptionType]: newDestinations,
    },
  }

  await trackPublicEvent(id, 'unsubscribe from emails', {
    type: notificationSubscriptionType,
  })

  const pg = createSupabaseDirectClient()
  await updatePrivateUser(pg, id, update)

  const settingsLink = `<p><a href="${escapeHtml(
    getNotificationSettingsUrl()
  )}">Manage the rest of your notification settings</a></p>`

  if (wantsToOptOutAll) {
    return html(
      page(
        `<p>You've opted out of all non-essential email notifications.</p>
        ${settingsLink}`
      )
    )
  }

  const optOutAllUrl = getUnsubscribeUrl(id, optOutAllType)
  return html(
    page(
      `<p>You've been unsubscribed from emails about:
      <b>${escapeHtml(description.detailed)}</b></p>
      <p><a href="${escapeHtml(
        optOutAllUrl
      )}">Unsubscribe from all emails</a></p>
      ${settingsLink}`
    )
  )
}

const NO_STORE = { 'cache-control': 'no-store' }
const text = (body: string, status: number) =>
  new Response(body, { status, headers: NO_STORE })
const html = (body: string) =>
  new Response(body, {
    headers: { ...NO_STORE, 'content-type': 'text/html; charset=utf-8' },
  })

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const page = (body: string) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Unsubscribe from ${escapeHtml(instanceName())} emails</title>
  <style>
    body { margin: 0; background: #F4F4F4; font-family: Arial, Helvetica, sans-serif; color: #000; }
    main { max-width: 550px; margin: 24px auto; padding: 24px; background: #fff; }
    .name { display: block; margin-bottom: 16px; color: #4337c9; font-size: 20px;
      letter-spacing: 2px; text-decoration: none; }
    p { font-size: 18px; line-height: 24px; }
    button { font-size: 18px; padding: 10px 20px; border: 0; border-radius: 6px;
      background: #4337c9; color: #fff; cursor: pointer; }
  </style>
</head>
<body>
  <main>
    <a class="name" href="${escapeHtml(instanceUrl('/'))}">${escapeHtml(
  instanceName().toUpperCase()
)}</a>
    ${body}
  </main>
</body>
</html>
`
