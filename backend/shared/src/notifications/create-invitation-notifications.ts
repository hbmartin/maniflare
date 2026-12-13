import type { InvitationNomination } from 'common/invitation'
import type { Notification } from 'common/notification'
import type { User } from 'common/user'
import { getNotificationDestinationsForUser } from 'common/user-notification-preferences'
import type { Queryable } from 'shared/db/client'
import { insertNotificationToSupabase } from 'shared/supabase/notifications'
import { getPrivateUser, getUser } from 'shared/utils'

// In-app notifications for membership (ADR 0006): the Admins hear of each
// Nomination, and an inviter hears when their invitee joins. Each runs after
// the response, as the handler's continuation, so it can't fail the request.

async function notify(
  db: Queryable,
  userId: string,
  notification: Omit<Notification, 'userId'>
) {
  const privateUser = await getPrivateUser(userId, db)
  if (!privateUser) return
  const { sendToBrowser } = getNotificationDestinationsForUser(
    privateUser,
    notification.reason
  )
  if (sendToBrowser)
    await insertNotificationToSupabase({ ...notification, userId }, db)
}

/** Tells every active Admin that `nominator` nominated someone. */
export async function createNominationNotifications(
  db: Queryable,
  nomination: InvitationNomination,
  nominator: Pick<User, 'username' | 'avatarUrl'>
) {
  const adminIds = await db.map(
    `select id from users where role = 'admin' and deactivated_time is null`,
    [],
    (r: { id: string }) => r.id
  )
  for (const adminId of adminIds) {
    await notify(db, adminId, {
      id: `${nomination.id}-nominated`,
      reason: 'invitation_nominated',
      createdTime: Date.now(),
      isSeen: false,
      sourceId: nomination.id,
      sourceType: 'invitation',
      sourceUpdateType: 'created',
      sourceUserId: nomination.nominatedById,
      sourceUserName: nominator.username,
      sourceUserUsername: nominator.username,
      sourceUserAvatarUrl: nominator.avatarUrl,
      sourceText: nomination.email,
      sourceSlug: '/admin/invitations',
      data: { nominatorId: nomination.nominatedById },
    })
  }
}

/**
 * Tells the inviter that `userId`, just onboarded, joined from their
 * Invitation. Not for the bootstrap Admins, whose Invitations no one made,
 * nor for a deactivated inviter.
 */
export async function createInviteeJoinedNotification(
  db: Queryable,
  userId: string
) {
  const invitation = await db.oneOrNone<{ id: string; inviterId: string }>(
    `select i.id, i.invited_by_id as "inviterId" from invitations i
     join users u on u.id = i.invited_by_id
     where i.accepted_user_id = $1 and u.deactivated_time is null`,
    [userId]
  )
  if (!invitation) return
  const invitee = await getUser(userId, db)
  if (!invitee) return
  await notify(db, invitation.inviterId, {
    id: `${invitation.id}-joined`,
    reason: 'invitee_joined',
    createdTime: Date.now(),
    isSeen: false,
    sourceId: invitee.id,
    sourceType: 'user',
    sourceUpdateType: 'created',
    sourceUserId: invitee.id,
    sourceUserName: invitee.username,
    sourceUserUsername: invitee.username,
    sourceUserAvatarUrl: invitee.avatarUrl,
    sourceText: '',
  })
}
