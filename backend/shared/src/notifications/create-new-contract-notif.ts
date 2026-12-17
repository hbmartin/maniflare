import { convertPrivateUser } from 'common/db/convert'
import { Notification } from 'common/notification'
import { User } from 'common/user'
import { Contract } from 'common/contract'
import { forEach } from 'lodash'
import { sendBulkEmails, getNewFollowedMarketEmail, EmailAndTemplateEntry } from '../emails'
import {
  getNotificationDestinationsForUser,
  notification_preference,
  userIsBlocked,
} from 'common/user-notification-preferences'
import { createSupabaseDirectClient } from 'shared/supabase/init'

import { bulkInsertNotifications } from 'shared/supabase/notifications'

export const createNewContractNotification = async (
  contractCreator: User,
  contract: Contract,
  idempotencyKey: string,
  text: string
) => {
  const pg = createSupabaseDirectClient()
  const bulkNotifications: Notification[] = []
  const bulkEmails: EmailAndTemplateEntry[] = []

  const privateUsers = await pg.map(
    `select private_users.*, users.username as name from private_users
           join users on private_users.id = users.id
           where private_users.id in
           (select user_id from user_follows where follow_id = $1)`,
    [contractCreator.id],
    (r) => ({ ...convertPrivateUser(r), name: r.name })
  )
  const followerUserIds = privateUsers.map((user) => user.id)
  const privateUserMap = new Map(privateUsers.map((user) => [user.id, user]))
  const sendNotificationsIfSettingsAllow = (userId: string, reason: notification_preference) => {
    const privateUser = privateUserMap.get(userId)
    if (!privateUser) return
    if (userIsBlocked(privateUser, contractCreator.id)) return
    const { sendToBrowser, sendToEmail } = getNotificationDestinationsForUser(privateUser, reason)
    if (sendToBrowser) {
      const notification: Notification = {
        id: idempotencyKey,
        userId: userId,
        reason,
        createdTime: Date.now(),
        isSeen: false,
        sourceId: contract.id,
        sourceType: 'contract',
        sourceUpdateType: 'created',
        sourceUserId: contractCreator.id,
        sourceUserName: contractCreator.username,
        sourceUserUsername: contractCreator.username,
        sourceUserAvatarUrl: contractCreator.avatarUrl,
        sourceText: text,
        sourceSlug: contract.slug,
        sourceTitle: contract.question,
        sourceContractSlug: contract.slug,
        sourceContractId: contract.id,
        sourceContractTitle: contract.question,
        sourceContractCreatorUsername: contract.creatorUsername,
      }
      bulkNotifications.push(notification)
    }
    if (sendToEmail && reason === 'contract_from_followed_user') {
      const entry = getNewFollowedMarketEmail(reason, privateUser.name, privateUser, contract)
      if (entry) bulkEmails.push(entry)
    }
  }

  // Mentions are off for now (dev-docs/mentions-composer.md), so a new
  // Market's notice goes to its creator's followers only.
  if (contract.visibility == 'public') {
    forEach(followerUserIds, (userId) =>
      sendNotificationsIfSettingsAllow(userId, 'contract_from_followed_user')
    )
  }
  await bulkInsertNotifications(bulkNotifications, pg)

  await sendBulkEmails(
    `New market from ${contractCreator.name}: ${contract.question}`,
    'new-market-from-followed-user-bulk',
    bulkEmails,
    contractCreator.name
  )
}
