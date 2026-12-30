import type { DisplayUser } from 'common/api/user-types'
import { api } from 'web/lib/api/api'

export type { DisplayUser }

export async function getUserById(id: string) {
  return api('user/by-id/:id/lite', { id })
}

export async function getFullUserById(id: string) {
  return api('user/by-id/:id', { id })
}

export async function getPrivateUserSafe() {
  try {
    return await api('me/private')
  } catch {
    return null
  }
}

export async function searchUsers(
  prompt: string,
  limit: number,
  /** Leaves out Deactivated Members. */
  activeOnly?: boolean
) {
  return api('search-users', { term: prompt, limit, activeOnly })
}

export async function getDisplayUsers(userIds: string[]) {
  if (userIds.length === 0) return []
  return api('users/by-id', { ids: userIds })
}
