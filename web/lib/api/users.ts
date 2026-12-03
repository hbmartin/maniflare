import type { DisplayUser } from 'common/api/user-types'
import { APIError, api } from 'web/lib/api/api'

export type { DisplayUser }

export async function getUserById(id: string) {
  return api('user/by-id/:id/lite', { id })
}

export async function getUserByUsername(username: string) {
  return api('user/:username/lite', { username })
}

export async function getFullUserByUsername(username: string) {
  return api('user/:username', { username })
}

export async function getFullUserById(id: string) {
  return api('user/by-id/:id', { id })
}

export async function getUserSafe(userId: string) {
  try {
    return await getFullUserById(userId)
  } catch (e) {
    if (e instanceof APIError && e.code === 404) {
      return null
    }
    throw e
  }
}

export async function getPrivateUserSafe() {
  try {
    return await api('me/private')
  } catch {
    return null
  }
}

export async function searchUsers(prompt: string, limit: number) {
  return api('search-users', { term: prompt, limit: limit })
}

export async function getDisplayUsers(userIds: string[]) {
  if (userIds.length === 0) return []
  return api('users/by-id', { ids: userIds })
}

export async function getProfitRank(userId: string) {
  return (await api('get-user-ranks', { userId })).profitRank
}

export async function getCreatorRank(userId: string) {
  return (await api('get-user-ranks', { userId })).creatorRank
}
