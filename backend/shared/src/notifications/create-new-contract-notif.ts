import { convertPrivateUser } from 'common/db/convert'
import { NewMarketMentionData, Notification, NotificationReason } from 'common/notification'
import { User } from 'common/user'
import { Contract } from 'common/contract'
import { nanoid } from 'common/util/random'
import { sendBulkEmails, getNewFollowedMarketEmail, EmailAndTemplateEntry } from '../emails'
import {
  getNotificationDestinationsForUser,
  userIsBlocked,
} from 'common/user-notification-preferences'
import { createSupabaseDirectClient } from 'shared/supabase/init'

import { bulkInsertNotifications } from 'shared/supabase/notifications'

const buildNotification = (
  id: string,
  userId: string,
  reason: NotificationReason,
  sourceUser: User,
  contract: Contract,
  data?: NewMarketMentionData
): Notification => ({
  id,
  userId,
  reason,
  createdTime: Date.now(),
  isSeen: false,
  sourceId: contract.id,
  sourceType: 'contract',
  sourceUpdateType: 'created',
  sourceUserId: sourceUser.id,
  sourceUserName: sourceUser.username,
  sourceUserUsername: sourceUser.username,
  sourceUserAvatarUrl: sourceUser.avatarUrl,
  sourceText: contract.description,
  sourceSlug: contract.slug,
  sourceTitle: contract.question,
  sourceContractSlug: contract.slug,
  sourceContractId: contract.id,
  sourceContractTitle: contract.question,
  sourceContractCreatorUsername: contract.creatorUsername,
  ...(data && { data }),
})

/**
 * Tells the creator's followers of a new market, and the Members its rules
 * mention, who needn't follow anyone. A follower who's mentioned gets one
 * notice, of the mention, unless they turned mentions off. Mentions send no
 * email.
 */
export const createNewContractNotification = async (
  contractCreator: User,
  contract: Contract,
  idempotencyKey: string,
  mentionedMemberIds: string[]
) => {
  const pg = createSupabaseDirectClient()
  const bulkNotifications: Notification[] = []
  const bulkEmails: EmailAndTemplateEntry[] = []

  const privateUsers = await pg.map(
    `select private_users.*, users.username as name,
           private_users.id in (select user_id from user_follows where follow_id = $1) as follows
           from private_users
           join users on private_users.id = users.id
           where private_users.id in (select user_id from user_follows where follow_id = $1)
             or private_users.id in ($2:list)`,
    [contractCreator.id, mentionedMemberIds],
    (r) => ({
      privateUser: { ...convertPrivateUser(r), name: r.name as string },
      follows: !!r.follows,
    })
  )
  for (const { privateUser, follows } of privateUsers) {
    if (privateUser.id === contractCreator.id) continue
    if (userIsBlocked(privateUser, contractCreator.id)) continue

    const mention =
      mentionedMemberIds.includes(privateUser.id) &&
      getNotificationDestinationsForUser(privateUser, 'tagged_user').sendToBrowser
    // Followers hear of listed markets only; a mention can be in any.
    const followNotice =
      follows && contract.visibility === 'public'
        ? getNotificationDestinationsForUser(privateUser, 'contract_from_followed_user')
        : undefined

    if (mention || followNotice?.sendToBrowser)
      bulkNotifications.push(
        buildNotification(
          idempotencyKey,
          privateUser.id,
          mention ? 'tagged_user' : 'contract_from_followed_user',
          contractCreator,
          contract,
          mention && followNotice?.sendToBrowser ? { isNewFromFollowedUser: true } : undefined
        )
      )
    if (followNotice?.sendToEmail) {
      const entry = getNewFollowedMarketEmail(
        'contract_from_followed_user',
        privateUser.name,
        privateUser,
        contract
      )
      if (entry) bulkEmails.push(entry)
    }
  }
  await bulkInsertNotifications(bulkNotifications, pg)

  await sendBulkEmails(
    `New market from ${contractCreator.name}: ${contract.question}`,
    'new-market-from-followed-user-bulk',
    bulkEmails,
    contractCreator.name
  )
}

/** Tells the Members an edit to a market's rules mentions for the first time, in-app. */
export const createMentionInRulesNotification = async (
  editor: User,
  contract: Contract,
  mentionedMemberIds: string[]
) => {
  if (!mentionedMemberIds.length) return
  const pg = createSupabaseDirectClient()
  const privateUsers = await pg.map(
    `select * from private_users where id in ($1:list)`,
    [mentionedMemberIds],
    convertPrivateUser
  )
  // Not the key a new market's notice has: this Member may already have that one.
  const id = nanoid(6)
  await bulkInsertNotifications(
    privateUsers
      .filter(
        (privateUser) =>
          privateUser.id !== editor.id &&
          !userIsBlocked(privateUser, editor.id) &&
          getNotificationDestinationsForUser(privateUser, 'tagged_user').sendToBrowser
      )
      .map((privateUser) => buildNotification(id, privateUser.id, 'tagged_user', editor, contract)),
    pg
  )
}
