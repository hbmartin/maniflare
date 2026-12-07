import { chunk } from 'lodash'

import { instanceUrl } from 'common/instance-origin'
import { instanceDateString } from 'common/instance-timezone'
import { insertSql } from 'shared/db/write'
import type { JobContext } from 'shared/jobs/run-job'
import {
  queueMovementDigests,
  expireDigestClaims,
} from 'shared/email/movement-digests'
import { toEmailJob } from 'shared/send-email'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { log } from 'shared/utils'
import { DAY_MS } from 'common/util/time'
import { getNotificationDestinationsForUser } from 'common/user-notification-preferences'
import { PrivateUser } from 'common/user'
import { MarketMovementData, Notification } from 'common/notification'
import { getMarketMovementEmail, MarketMovementEmailData } from 'shared/emails'

const MOVEMENTS_TO_SEND = 6
const DIGEST_SUBJECT = 'Questions you follow are moving'

export async function sendUnseenMarketMovementNotifications(
  { startedAt }: Pick<JobContext, 'startedAt'> = { startedAt: Date.now() }
) {
  const pg = createSupabaseDirectClient()
  const day = instanceDateString(new Date(startedAt))
  await expireDigestClaims(pg)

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
          and cmn.created_time > $1 and cmn.created_time <= $3
          and n.data ->> 'isSeen' = 0
      ) latest
      where rn = 1
        -- The latest is the one to email, unless it went out already.
        and not exists (
          select 1 from contract_movement_notifications sent
          where sent.destination in ('email', 'email-uncertain')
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
          row_number() over (partition by n.user_id order by c.importance_score desc, n.notification_id) as importance_rank
        from latest_contract_notifications lcn
          join user_notifications n
            on n.notification_id = lcn.notification_id
            and n.user_id = lcn.user_id
          join private_users pu on n.user_id = pu.id
          join users u on pu.id = u.id
          join contracts c on lcn.contract_id = c.id
        where c.resolution is null
          and u.deactivated_time is null
          and not exists (
            select 1 from movement_digests d
            where d.day = $2 and d.user_id = u.id
          )
          and c.deleted = 0
    )
    select * from user_unseen_notifications
    where importance_rank <= ${MOVEMENTS_TO_SEND}
    order by user_id, importance_rank
  `,
    [startedAt - DAY_MS, day, startedAt]
  )
  // Aliased JSON columns come back as text.
  const results = rows.map((r) => ({
    ...r,
    notification: JSON.parse(r.notification),
    private_user: JSON.parse(r.private_user),
  }))

  if (results.length === 0) {
    log('No unseen market movement notifications to process')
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
  const digests: {
    id: string
    day: string
    user_id: string
    email_job: ReturnType<typeof toEmailJob>
    movement_ids: string[]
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
        const [email, data] = emailEntry
        digests.push({
          id: crypto.randomUUID(),
          day,
          user_id: privateUser.id,
          email_job: toEmailJob(
            email,
            DIGEST_SUBJECT,
            'market-movement-bulk',
            data
          ),
          movement_ids: renderable.map((row) => row.notification_id as string),
        })
      }
    }
  }

  await pg.runStatements(
    insertSql('movement_digests', digests, {
      onConflict: 'conflict (day, user_id) do nothing',
    })
  )
  // A member's digest today replaces any older one still pending: it has the
  // latest movements, and one email beats several arriving together.
  await pg.none(
    `update movement_digests set state = 'failed', email_job = 'null'
     where state = 'pending' and day < $1
       and user_id in (select user_id from movement_digests where day = $1)`,
    [day]
  )
  // Earlier days' digests still pending (rate limited until their queue
  // message ran out of retries, or waiting for EMAIL_FROM) go again, for a
  // few days, then are given up.
  const oldestDay = instanceDateString(
    new Date(startedAt - PENDING_DIGEST_DAYS * DAY_MS)
  )
  await pg.none(
    `update movement_digests set state = 'failed', email_job = 'null'
     where state = 'pending' and day < $1`,
    [oldestDay]
  )
  const pending = await pg.map(
    `select id from movement_digests where state = 'pending' and day >= $1
     order by day, user_id`,
    [oldestDay],
    (row) => row.id as string
  )
  for (const batch of chunk(pending, 50)) await queueMovementDigests(batch)
}

/**
 * How many days a digest the email provider kept refusing, or that waits for
 * EMAIL_FROM, is retried.
 */
const PENDING_DIGEST_DAYS = 3

export function truncateText(text: string | undefined, slice: number) {
  if (!text) {
    return text
  }
  if (text.length <= slice + 3) {
    return text
  }
  return text.slice(0, slice) + '...'
}
