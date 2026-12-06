import { APIError } from 'common/api/utils'
import { isReservedUsername } from 'common/envs/constants'
import { DEFAULT_AVATAR_URL, type PrivateUser, type User } from 'common/user'
import { getDefaultNotificationPreferences } from 'common/user-notification-preferences'
import { cleanDisplayName, cleanUsername } from 'common/util/clean-username'
import { DbError, type Db } from 'shared/db/client'
import { insertSql } from 'shared/db/write'
import { convertUser } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { normalizeEmail, pendingInvitation } from './membership'

export const STARTING_MANA_DESCRIPTION = 'Starting mana'

/**
 * Makes a signed-in invitee a User: they pick a username, the User gets the
 * Invitation's starting mana and role, and the Invitation is accepted. All of
 * it commits in one batch, which aborts if the Invitation stopped being
 * pending in the meantime.
 */
export async function onboardUser(
  db: Db,
  userId: string,
  props: { username: string; name?: string }
) {
  const username = props.username.trim()
  if (!username || cleanUsername(username) !== username)
    throw new APIError(
      400,
      'A username is 1 to 25 letters, numbers or underscores'
    )
  if (isReservedUsername(username))
    throw new APIError(400, 'That username is reserved')

  try {
    return await db.tx(async (tx) => {
      const account = await tx.oneOrNone<{ email: string }>(
        `select email from auth_user where id = $1`,
        [userId]
      )
      if (!account) throw new APIError(401, 'Not signed in')
      const email = normalizeEmail(account.email)
      const name =
        cleanDisplayName(props.name ?? email.replace(/@.*$/, '')) || username

      const [invitation, existing, taken] = await Promise.all([
        pendingInvitation(tx, email),
        tx.oneOrNone(`select 1 from users where id = $1`, [userId]),
        tx.oneOrNone(`select 1 from users where lower(username) = lower($1)`, [
          username,
        ]),
      ])
      if (existing) throw new APIError(403, 'User already exists')
      if (!invitation) throw new APIError(403, 'This email has no invitation')
      if (taken) throw new APIError(403, 'Username already taken')

      const now = Date.now()
      const startingMana = invitation.starting_mana
      const data: Partial<User> = {
        avatarUrl: DEFAULT_AVATAR_URL,
        streakForgiveness: 0,
        shouldShowWelcome: true,
        creatorTraders: { daily: 0, weekly: 0, monthly: 0, allTime: 0 },
      }
      const userRow: Row<'users'> = {
        id: userId,
        name,
        username,
        created_time: now,
        data: data as User,
        balance: startingMana,
        total_deposits: startingMana,
        is_bot: false,
        role: invitation.role,
        deactivated_time: null,
        auth_revoked_before: null,
        last_free_loan_claim: null,
      }
      const privateUser: PrivateUser = {
        id: userId,
        email,
        notificationPreferences: getDefaultNotificationPreferences(),
        blockedUserIds: [],
        blockedByUserIds: [],
        blockedContractIds: [],
        blockedGroupSlugs: [],
      }

      const writes = [
        ...insertSql('users', [userRow]),
        ...insertSql('private_users', [{ id: userId, data: privateUser }]),
        ...(startingMana > 0
          ? insertSql('txns', [
              {
                created_time: now,
                from_id: 'BANK',
                from_type: 'BANK',
                to_id: userId,
                to_type: 'USER',
                amount: startingMana,
                category: 'SIGNUP_BONUS',
                data: { description: STARTING_MANA_DESCRIPTION },
              },
            ])
          : []),
      ]
      for (const sql of writes) await tx.none(sql)
      await tx.none(
        `update invitations set accepted_time = $2, accepted_user_id = $3
         where id = $1 and accepted_time is null and revoked_time is null`,
        [invitation.id, now, userId]
      )
      tx.assert(
        `select 1 from invitations where id = $1 and accepted_user_id is not $2`,
        [invitation.id, userId]
      )

      return { user: convertUser(userRow), privateUser }
    })
  } catch (e) {
    if (!(e instanceof DbError)) throw e
    if (e.code === '23514')
      throw new APIError(403, 'This invitation is no longer valid')
    if (e.code === '23505')
      throw new APIError(
        403,
        /username/.test(e.message)
          ? 'Username already taken'
          : 'User already exists'
      )
    throw e
  }
}
