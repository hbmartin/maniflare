import { chunk } from 'lodash'

import { instanceUrl } from 'common/instance-origin'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { log } from 'shared/utils'
import { DAY_MS } from 'common/util/time'
import { getNotificationDestinationsForUser } from 'common/user-notification-preferences'
import { PrivateUser } from 'common/user'
import { MarketMovementData, Notification } from 'common/notification'
import {
  getMarketMovementEmail,
  MarketMovementEmailData,
  sendBulkEmails,
} from 'shared/emails'

const MOVEMENTS_TO_SEND = 6
// Emails queued, then recorded as sent, at a time: a run stopped partway
// (a Workflow step retried) emails only those it hadn't reached.
const EMAILS_PER_CHUNK = 50

// Each movement emailed gets a copy of its row with destination 'email', so
// it is never emailed again.
export async function sendUnseenMarketMovementNotifications() {
  const pg = createSupabaseDirectClient()

  const rows = await pg.manyOrNone(
    `
    with latest_contract_notifications as (
      select notification_id, contract_id, user_id from (
        select
          cmn.notification_id,
          cmn.contract_id,
          n.user_id,
          row_number() over (
            partition by cmn.contract_id, n.user_id
            order by cmn.created_time desc
          ) as rn
        from contract_movement_notifications cmn
          -- notification ids are 6-character random strings and are only
          -- unique per user (user_notifications' primary key is
          -- (user_id, notification_id)); joining on the id alone also picked
          -- up other users' unrelated notifications that shared one, and a
          -- "post" notification without movement data crashed every send
          -- from 2026-09-16 to 2026-10-08.
          join user_notifications n
            on n.notification_id = cmn.notification_id
            and n.user_id = cmn.user_id
        where cmn.destination = 'browser'
          and cmn.created_time > $1
          and n.data ->> 'isSeen' = 0
      ) latest
      where rn = 1
        -- The latest is the one to email, unless it went out already.
        and not exists (
          select 1 from contract_movement_notifications sent
          where sent.destination = 'email'
            and sent.user_id = latest.user_id
            and sent.notification_id = latest.notification_id
        )
    ),
    user_unseen_notifications as (
        select
          n.notification_id,
          n.data as notification,
          pu.data as private_user,
          u.id as user_id,
          u.name as user_name,
          row_number() over (partition by n.user_id order by c.importance_score desc) as importance_rank
        from latest_contract_notifications lcn
          join user_notifications n
            on n.notification_id = lcn.notification_id
            and n.user_id = lcn.user_id
          join private_users pu on n.user_id = pu.id
          join users u on pu.id = u.id
          join contracts c on lcn.contract_id = c.id
        where c.resolution is null
          and c.deleted = 0
    )
    select * from user_unseen_notifications
    where importance_rank <= ${MOVEMENTS_TO_SEND}
    order by user_id, importance_rank
  `,
    [Date.now() - DAY_MS]
  )
  // Aliased JSON columns come back as text.
  const results = rows.map((r) => ({
    ...r,
    notification: JSON.parse(r.notification),
    private_user: JSON.parse(r.private_user),
  }))

  if (results.length === 0) {
    log('No unseen market movement notifications to process')
    return
  }

  log(`Found ${results.length} unseen market movement notifications`)

  // Group notifications by user
  const userNotifications = new Map<string, typeof results>()
  for (const result of results) {
    const userId = result.private_user.id
    if (!userNotifications.has(userId)) {
      userNotifications.set(userId, [])
    }
    userNotifications.get(userId)?.push(result)
  }

  log(
    `Found ${userNotifications.size} users with unseen market movement notifications`
  )

  // Prepare notifications for sending
  const bulkEmails: {
    entry: NonNullable<ReturnType<typeof getMarketMovementEmail>>
    sent: { u: string; n: string }[]
  }[] = []

  for (const [_, userResults] of userNotifications) {
    const privateUser = userResults[0].private_user as PrivateUser
    const userName = userResults[0].user_name as string

    const { sendToEmail } = getNotificationDestinationsForUser(
      privateUser,
      'market_movements'
    )

    // Prepare email notification (using up to MOVEMENTS_TO_SEND notifications)
    if (sendToEmail) {
      // A notification without movement data cannot be rendered. The join
      // above should make this impossible; if it ever happens again, drop the
      // row rather than let one bad notification cancel every user's email.
      const renderable = userResults.filter(
        (result) => (result.notification as Notification).data
      )
      if (renderable.length < userResults.length) {
        log.warn(
          `[send-unseen-notifications] skipping ${
            userResults.length - renderable.length
          } notification(s) without movement data for user ${privateUser.id}`
        )
      }
      if (renderable.length === 0) continue

      const marketMovements: MarketMovementEmailData[] = renderable.map(
        (result) => {
          const notification = result.notification as Notification
          const {
            sourceContractTitle: question,
            sourceContractCreatorUsername: creatorUsername,
            sourceContractSlug: slug,
          } = notification
          const data = notification.data as MarketMovementData
          const startProb = data.val_start
          const endProb = data.val_end
          const answerText = data.answerText

          return {
            questionTitle: question!,
            questionUrl: instanceUrl(`/${creatorUsername}/${slug}`),
            prob: `${Math.round(endProb * 100)}%`,
            startProb,
            endProb,
            answerText,
          }
        }
      )

      const emailEntry = getMarketMovementEmail(
        userName,
        privateUser,
        marketMovements,
        MOVEMENTS_TO_SEND
      )
      if (emailEntry) {
        bulkEmails.push({
          entry: emailEntry,
          sent: renderable.map((r) => ({
            u: privateUser.id,
            n: r.notification_id as string,
          })),
        })
      }
    }
  }

  // Send emails
  if (bulkEmails.length > 0) {
    log(`Sending ${bulkEmails.length} market movement emails`)
  }
  for (const emails of chunk(bulkEmails, EMAILS_PER_CHUNK)) {
    await sendBulkEmails(
      'Questions you follow are moving',
      'market-movement-bulk',
      emails.map((e) => e.entry)
    )
    // Notification ids are only unique per User, so by (user, id) pairs.
    await pg.none(
      `insert into contract_movement_notifications (contract_id, answer_id,
         user_id, prev_val, new_val, prev_val_start_time, new_val_start_time,
         destination, notification_id)
       select cmn.contract_id, cmn.answer_id, cmn.user_id, cmn.prev_val,
         cmn.new_val, cmn.prev_val_start_time, cmn.new_val_start_time, 'email',
         cmn.notification_id
       from contract_movement_notifications cmn
       join json_each($1) sent
         on cmn.user_id = sent.value ->> '$.u'
         and cmn.notification_id = sent.value ->> '$.n'
       where cmn.destination = 'browser'`,
      [JSON.stringify(emails.flatMap((e) => e.sent))]
    )
  }
}

export function truncateText(text: string | undefined, slice: number) {
  if (!text) {
    return text
  }
  if (text.length <= slice + 3) {
    return text
  }
  return text.slice(0, slice) + '...'
}
