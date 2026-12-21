import { toUserAPIResponse } from 'common/api/user-types'
import { ContractComment } from 'common/comment'
import { Contract } from 'common/contract'
import { DEFAULT_AVATAR_URL, type User } from 'common/user'
import { isReservedUsername } from 'common/envs/constants'
import { cleanUsername } from 'common/util/clean-username'
import { removeUndefinedProps } from 'common/util/object'
import { cloneDeep } from 'lodash'
import { trackAuditEvent } from 'shared/audit-events'
import { DbError } from 'shared/db/client'
import { throwErrorIfNotAdmin } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updateUser } from 'shared/supabase/users'
import { FieldVal, updateData } from 'shared/supabase/utils'
import { getUser } from 'shared/utils'
import { broadcastUpdatedUser } from 'shared/websockets/helpers'
import { APIError, APIHandler } from './helpers/endpoint'

export const updateMe: APIHandler<'me/update'> = async (props, auth) => {
  const { userId: targetUserId, ...updateProps } = props
  const update = cloneDeep(updateProps)

  // Determine if this is an admin update or self-update
  const isAdminUpdate = !!targetUserId
  const userId = targetUserId ?? auth.uid
  const user = await getUser(userId)
  if (!user)
    throw new APIError(
      404,
      isAdminUpdate ? 'Member not found' : "We couldn't find you. Sign in again."
    )

  // If admin update, check admin permissions
  if (isAdminUpdate) {
    throwErrorIfNotAdmin(auth)
  } else {
    if (user.userDeleted) throw new APIError(403, 'Your profile has been deleted')
    // Only check bans for self-updates, allow admins to update banned users
    if (user.isBannedFromPosting) {
      throw new APIError(403, 'You are banned from posting')
    }
  }

  if (update.username) {
    // Check if user is restricted from changing username (self-update only, admins can bypass)
    if (!isAdminUpdate && user.canChangeUsername === false) {
      throw new APIError(
        403,
        'You are not allowed to change your username. Ask an Admin if you think this is a mistake.'
      )
    }
    const cleanedUsername = cleanUsername(update.username)
    if (!cleanedUsername) throw new APIError(400, 'Invalid username')
    if (cleanedUsername !== user.username && isReservedUsername(cleanedUsername))
      throw new APIError(403, 'This username is reserved')
    update.username = cleanedUsername
  }

  if (update.avatarUrl === '') {
    update.avatarUrl = DEFAULT_AVATAR_URL
  }

  const pg = createSupabaseDirectClient()

  try {
    await pg.tx(async (tx) => {
      const { birthday, ...rest } = update
      if (Object.keys(rest).length) await updateUser(tx, userId, removeUndefinedProps(rest))
      if (birthday !== undefined)
        await updateData(tx, 'users', 'id', {
          id: userId,
          birthday,
          birthdayRevision: FieldVal.incrementFromZero(1),
        })
      if (update.avatarUrl !== undefined) {
        const contractUpdate: Partial<Contract> = {
          creatorAvatarUrl: update.avatarUrl,
        }
        const commentUpdate: Partial<ContractComment> = {
          userAvatarUrl: update.avatarUrl,
        }
        await tx.none('update contracts set data = json_patch(data, $1) where creator_id = $2', [
          contractUpdate,
          userId,
        ])
        await tx.none(
          'update contract_comments set data = json_patch(data, $1) where user_id = $2',
          [commentUpdate, userId]
        )
      }
    })
  } catch (error) {
    if (
      error instanceof DbError &&
      error.code === '23505' &&
      error.message.includes('users_username_unique')
    ) {
      throw new APIError(403, 'Username already taken')
    }
    throw error
  }

  if (isAdminUpdate) {
    trackAuditEvent(auth.uid, 'admin update user', undefined, undefined, {
      userId: userId,
      updates: update,
    })
  }

  if (update.birthday === undefined) return toUserAPIResponse({ ...user, ...update })

  // The birthday as committed, with its revision: this save's, or that of a
  // newer one from another tab. A page orders both the response and the
  // broadcast by the revision, since either can arrive late.
  const saved = await pg.one<Pick<User, 'birthday' | 'birthdayRevision'>>(
    `select data ->> '$.birthday' as birthday,
       data ->> '$.birthdayRevision' as "birthdayRevision"
     from users where id = $1`,
    [userId]
  )
  broadcastUpdatedUser({ id: userId, ...saved })
  return toUserAPIResponse({ ...user, ...update, ...saved })
}
