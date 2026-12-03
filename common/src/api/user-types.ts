import { BOT_USERNAMES } from 'common/envs/constants'
import { instanceUrl } from 'common/instance-origin'
import { User, type UserRole } from 'common/user'

export type DisplayUser = {
  id: string
  name: string
  username: string
  avatarUrl: string
  isBot?: boolean
  isBannedFromPosting?: boolean
  role?: UserRole
}

export type FullUser = User & {
  url: string
  isBot?: boolean
  isAdmin?: boolean
  isTrustworthy?: boolean
}

// Convert user to API response format.
export function toUserAPIResponse(user: User): FullUser {
  return {
    ...user,
    url: instanceUrl(`/${user.username}`),
    isBot: user.isBot ?? BOT_USERNAMES.includes(user.username),
    isAdmin: user.role === 'admin',
    isTrustworthy: user.role === 'mod',
  }
}
