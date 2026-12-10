import { inviteModeFor, type InviteMode } from 'common/invitation'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useUser } from 'web/hooks/use-user'

/**
 * How the signed-in User may invite (common/invitation inviteModeFor), or
 * undefined while unknown. Admins and Mods invite under every policy, so
 * only other Users read it. The read is cached until a full reload.
 */
export function useInviteMode(): InviteMode | undefined {
  const user = useUser()
  const needsPolicy = !!user && !user.role
  const { data } = useAPIGetter(
    'get-invitation-settings',
    needsPolicy ? {} : undefined
  )
  if (!user) return undefined
  if (user.role) return inviteModeFor(user.role, 'admins')
  return data ? inviteModeFor(null, data.policy) : undefined
}
