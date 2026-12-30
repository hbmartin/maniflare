import { convertPrivateUser } from 'common/db/convert'
import { CommentNotificationData, Notification, NotificationReason } from 'common/notification'
import { User } from 'common/user'
import { Contract } from 'common/contract'
import { log } from 'shared/utils'
import { difference, uniq } from 'lodash'
import { removeUndefinedProps } from 'common/util/object'
import { sendBulkEmails, getNewCommentEmail, EmailAndTemplateEntry } from '../emails'
import {
  getNotificationDestinationsForUser,
  notification_destination_types,
  userIsBlocked,
} from 'common/user-notification-preferences'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { type MentionRecipients } from 'shared/mentions'
import { getUniqueBettorIds, getUniqueVoterIds } from 'shared/supabase/contracts'
import { bulkInsertNotifications } from 'shared/supabase/notifications'
import { nanoid } from 'common/util/random'
import { replied_users_info } from 'shared/create-notification'

// A mention reaches a Member whether or not they follow the market.
const MENTION_REASONS: NotificationReason[] = ['tagged_user', 'tagged_all_traders']

/** Tells the Members an edit to a comment mentions for the first time, and no one else. */
export const createMentionInCommentNotification = async (
  commentId: string,
  editor: User,
  text: string,
  contract: Contract,
  mentions: MentionRecipients
) => {
  if (!mentions.memberIds.length && !mentions.traders) return
  await createCommentOnContractNotification(commentId, editor, text, contract, {}, mentions, true)
}

export const createCommentOnContractNotification = async (
  sourceId: string,
  sourceUser: User,
  sourceText: string,
  sourceContract: Contract,
  repliedUsersInfo: replied_users_info,
  mentions: MentionRecipients,
  onlyMentions = false
) => {
  // Bots deliver silently. Temporary blanket mute until the per-user bot
  // notification level ships; see PR #4001. isBot is the users.is_bot column
  // (convertUser maps it), so mod changes via set-bot-status apply at once.
  if (sourceUser.isBot) return

  const pg = createSupabaseDirectClient()

  const usersToReceivedNotifications: Record<string, notification_destination_types[]> = {}

  const followerIds = onlyMentions
    ? []
    : await pg.map(
        `select follow_id from contract_follows where contract_id = $1`,
        [sourceContract.id],
        (r) => r.follow_id
      )
  const isReply = Object.keys(repliedUsersInfo).length > 0
  const buildNotification = (userId: string, reason: NotificationReason) => {
    return removeUndefinedProps({
      id: nanoid(6),
      userId,
      reason,
      createdTime: Date.now(),
      isSeen: false,
      sourceId,
      sourceType: 'comment',
      sourceUpdateType: 'created',
      sourceContractId: sourceContract.id,
      sourceUserId: sourceUser.id,
      sourceUserName: sourceUser.username,
      sourceUserUsername: sourceUser.username,
      sourceUserAvatarUrl: sourceUser.avatarUrl,
      sourceText,
      sourceContractCreatorUsername: sourceContract.creatorUsername,
      sourceContractTitle: sourceContract.question,
      sourceContractSlug: sourceContract.slug,
      sourceSlug: sourceContract.slug,
      sourceTitle: sourceContract.question,
      data: {
        isReply,
      } as CommentNotificationData,
    }) as Notification
  }

  // Only the market's creator, a Mod or an Admin can mention everyone who bet.
  // Those reached only that way get their own preference, so they can turn
  // these off and still hear when someone mentions them by name.
  const canMentionTraders =
    mentions.traders && (sourceUser.id === sourceContract.creatorId || !!sourceUser.role)
  const bettorIds =
    !onlyMentions || canMentionTraders ? await getUniqueBettorIds(sourceContract.id, pg) : []

  const mentionedTraderIds = canMentionTraders
    ? difference(
        uniq([...bettorIds, ...(await getUniqueVoterIds(sourceContract.id, pg))]),
        mentions.memberIds
      )
    : []

  const allRelevantUserIds = onlyMentions
    ? uniq([...mentions.memberIds, ...mentionedTraderIds])
    : uniq([
        ...mentions.memberIds,
        ...mentionedTraderIds,
        ...followerIds,
        sourceContract.creatorId,
        ...(repliedUsersInfo ? Object.keys(repliedUsersInfo) : []),
        ...bettorIds,
      ])
  if (!allRelevantUserIds.length) return
  const bulkNotifications: Notification[] = []
  const bulkEmails: EmailAndTemplateEntry[] = []
  const privateUsers = await pg.map(
    `select private_users.*, users.username as name from private_users
           join users on private_users.id = users.id
           where private_users.id in ($1:list)
             and users.deactivated_time is null`,
    [allRelevantUserIds],
    (r) => ({ ...convertPrivateUser(r), name: r.name })
  )
  const privateUserMap = new Map(privateUsers.map((user) => [user.id, user]))

  const sendNotificationsIfSettingsPermit = async (userId: string, reason: NotificationReason) => {
    const privateUser = privateUserMap.get(userId)
    if (
      !privateUser ||
      sourceUser.id == userId ||
      userIsBlocked(privateUser, sourceUser.id) ||
      (!followerIds.some((id) => id === userId) && !MENTION_REASONS.includes(reason))
    )
      return

    const { sendToBrowser, sendToEmail } = getNotificationDestinationsForUser(privateUser, reason)

    const receivedNotifications = usersToReceivedNotifications[userId] ?? []

    // Browser notifications
    if (sendToBrowser && !receivedNotifications.includes('browser')) {
      bulkNotifications.push(buildNotification(userId, reason))
      receivedNotifications.push('browser')
    }

    // Email notifications
    if (sendToEmail && !receivedNotifications.includes('email')) {
      const { bet } = repliedUsersInfo?.[userId] ?? {}
      // TODO: change subject of email title to be more specific, i.e.: replied to you on/tagged you on/comment
      const email = getNewCommentEmail(
        reason,
        privateUser,
        privateUser.name,
        sourceUser,
        sourceContract,
        sourceText,
        sourceId,
        bet
      )
      if (email) {
        bulkEmails.push(email)
      }
      receivedNotifications.push('email')
    }
    usersToReceivedNotifications[userId] = receivedNotifications
  }

  log('notifying replies')
  if (repliedUsersInfo && !onlyMentions) {
    await Promise.all(
      Object.keys(repliedUsersInfo).map(async (userId) =>
        sendNotificationsIfSettingsPermit(
          userId,
          repliedUsersInfo[userId].repliedToType === 'answer'
            ? 'reply_to_users_answer'
            : 'reply_to_users_comment'
        )
      )
    )
  }
  log('notifying mentioned members')
  await Promise.all(
    mentions.memberIds.map((userId) => sendNotificationsIfSettingsPermit(userId, 'tagged_user'))
  )
  await Promise.all(
    mentionedTraderIds.map((userId) =>
      sendNotificationsIfSettingsPermit(userId, 'tagged_all_traders')
    )
  )
  if (!onlyMentions) {
    log('notifying creator')
    await sendNotificationsIfSettingsPermit(sourceContract.creatorId, 'all_comments_on_my_markets')
    log('notifying bettors')
    await Promise.all(
      bettorIds.map(async (userId) =>
        sendNotificationsIfSettingsPermit(userId, 'comment_on_contract_with_users_shares_in')
      )
    )
    log('notifying followers')
    await Promise.all(
      followerIds.map(async (userId) =>
        sendNotificationsIfSettingsPermit(userId, 'comment_on_contract_you_follow')
      )
    )
  }
  await bulkInsertNotifications(bulkNotifications, pg)
  await sendBulkEmails(
    `Comment on ${sourceContract.question}`,
    'market-comment-bulk',
    bulkEmails,
    sourceUser.name
  )
}
