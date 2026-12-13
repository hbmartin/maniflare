import { toUserAPIResponse } from 'common/api/user-types'
import { ContractComment } from 'common/comment'
import { Contract } from 'common/contract'
import { DEFAULT_AVATAR_URL } from 'common/user'
import { isReservedUsername } from 'common/envs/constants'
import { cleanUsername } from 'common/util/clean-username'
import { removeUndefinedProps } from 'common/util/object'
import { cloneDeep } from 'lodash'
import { trackAuditEvent } from 'shared/audit-events'
import { DbError } from 'shared/db/client'
import { throwErrorIfNotAdmin } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updateUser } from 'shared/supabase/users'
import { getUser } from 'shared/utils'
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
      isAdminUpdate ? 'Target user not found' : 'Your account was not found'
    )

  // If admin update, check admin permissions
  if (isAdminUpdate) {
    throwErrorIfNotAdmin(auth)
  } else {
    if (user.userDeleted) throw new APIError(403, 'Your account is deleted')
    // Only check bans for self-updates, allow admins to update banned users
    if (user.isBannedFromPosting) {
      throw new APIError(403, 'Your account is banned')
    }
  }

  if (update.username) {
    // Check if user is restricted from changing username (self-update only, admins can bypass)
    if (!isAdminUpdate && user.canChangeUsername === false) {
      throw new APIError(
        403,
        'You are not allowed to change your username. Contact support if you believe this is an error.'
      )
    }
    const cleanedUsername = cleanUsername(update.username)
    if (!cleanedUsername) throw new APIError(400, 'Invalid username')
    if (
      cleanedUsername !== user.username &&
      isReservedUsername(cleanedUsername)
    )
      throw new APIError(403, 'This username is reserved')
    update.username = cleanedUsername
  }

  if (update.avatarUrl === '') {
    update.avatarUrl = DEFAULT_AVATAR_URL
  }

  const pg = createSupabaseDirectClient()

  try {
    await pg.tx(async (tx) => {
      await updateUser(tx, userId, removeUndefinedProps(update))
      if (update.avatarUrl !== undefined) {
        const contractUpdate: Partial<Contract> = {
          creatorAvatarUrl: update.avatarUrl,
        }
        const commentUpdate: Partial<ContractComment> = {
          userAvatarUrl: update.avatarUrl,
        }
        await tx.none(
          'update contracts set data = json_patch(data, $1) where creator_id = $2',
          [contractUpdate, userId]
        )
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

  return toUserAPIResponse({ ...user, ...update })
}
