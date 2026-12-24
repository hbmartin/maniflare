import { usePathname } from 'next/navigation'
import { createContext, useContext, useEffect } from 'react'

import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import type { APIResponse } from 'common/api/schema'
import { invitationStatus, inviteModeFor, nominationStatus } from 'common/invitation'
import { isAdminOrMod, type User } from 'common/user'
import { useAsyncData } from 'web/hooks/use-async-data'
import { useIsPageVisible } from 'web/hooks/use-page-visible'
import { useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'

// The navigation's answer, for the sidebar, the avatar menu and the pages
// under it: the footer and the Club page's banner.
const ShowInvitesContext = createContext(false)
export const ShowInvitesProvider = ShowInvitesContext.Provider
export const useNavigationShowsInvites = () => useContext(ShowInvitesContext)

/**
 * Whether the navigation links to the Invitations page: always for Admins
 * and Mods; for another User while the policy lets them invite, or while
 * they have an Invitation or Nomination pending, which they can revoke or
 * withdraw there. It's checked again on each page (`enabled`: the page shows
 * a navigation). Until the answer comes, or if the check fails, the last
 * answer shows, so the item doesn't blink on every page.
 */
export function useShowInvites(enabled: boolean) {
  const user = useUser()
  const pathname = usePathname()
  const isPageVisible = useIsPageVisible()
  const member = user && !isAdminOrMod(user) ? user : undefined
  const mine = useAsyncData(
    member && enabled && isPageVisible ? `${member.id}:${pathname}` : undefined,
    () => api('my-invitations')
  )
  const fresh = member && mine ? showsInvites(member, mine) : undefined
  const [lastKnown, setLastKnown] = usePersistentInMemoryState<boolean | undefined>(
    undefined,
    `show-invites-${member?.id ?? ''}`
  )

  useEffect(() => {
    if (fresh !== undefined) setLastKnown(fresh)
  }, [fresh])

  if (!user) return false
  if (!member) return true
  return fresh ?? lastKnown ?? false
}

function showsInvites(user: User, mine: APIResponse<'my-invitations'>) {
  return (
    inviteModeFor(user.role, mine.settings.policy) !== null ||
    mine.invitations.some((i) => invitationStatus(i) === 'pending') ||
    mine.nominations.some((n) => nominationStatus(n) === 'pending')
  )
}
