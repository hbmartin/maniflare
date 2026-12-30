import { instanceUrl } from 'common/instance-origin'
import { User, type UserRole } from 'common/user'

export type DisplayUser = {
  id: string
  /** @deprecated Use username. */
  name: string
  username: string
  avatarUrl: string
  isBot?: boolean
  isBannedFromPosting?: boolean
  /** Deactivated. */
  userDeleted?: boolean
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
    name: user.username,
    url: instanceUrl(`/${user.username}`),
    isBot: user.isBot ?? false,
    isAdmin: user.role === 'admin',
    isTrustworthy: user.role === 'mod',
  }
}
