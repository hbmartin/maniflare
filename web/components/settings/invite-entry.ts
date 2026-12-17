import type { APIResponse } from 'common/api/schema'
import { invitationStatus, inviteModeFor, nominationStatus } from 'common/invitation'
import type { User } from 'common/user'

/**
 * What Settings offers for inviting, by the Invitation policy: `invite` when
 * the Member may invite directly (Admins and Mods always), `nominate` when
 * they may ask an Admin to, `pending` when they can't now but have an
 * Invitation or Nomination waiting, and null otherwise.
 */
export function inviteEntry(
  user: Pick<User, 'role'>,
  mine: Pick<APIResponse<'my-invitations'>, 'settings' | 'invitations' | 'nominations'>
): 'invite' | 'nominate' | 'pending' | null {
  const mode = inviteModeFor(user.role, mine.settings.policy)
  if (mode === 'nominate') return 'nominate'
  if (mode) return 'invite'
  const waiting =
    mine.invitations.some((i) => invitationStatus(i) === 'pending') ||
    mine.nominations.some((n) => nominationStatus(n) === 'pending')
  return waiting ? 'pending' : null
}
