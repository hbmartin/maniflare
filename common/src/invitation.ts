import { STARTING_BALANCE } from 'common/economy'
import type { UserRole } from 'common/user'

// An offer of membership to an email address, from an Admin, a Mod, or any
// User when the Invitation policy allows. It stays pending until the invitee
// signs in and picks a username, or it is revoked.
export type Invitation = {
  id: string
  email: string
  startingMana: number
  role: 'admin' | 'mod' | null
  invitedById: string | null
  createdTime: number
  lastSentTime: number | null
  acceptedTime: number | null
  acceptedUserId: string | null
  revokedTime: number | null
}

export type InvitationDeliveryStatus = 'sent' | 'logged'

export type InvitationSendResult = Invitation & {
  deliveryStatus: InvitationDeliveryStatus
}

export type InvitationCreateResult = Invitation & {
  deliveryStatus?: InvitationDeliveryStatus | 'failed' | 'needs-admin'
}

export type InvitationStatus = 'pending' | 'accepted' | 'revoked'

export const invitationStatus = (invitation: Invitation): InvitationStatus =>
  invitation.acceptedTime
    ? 'accepted'
    : invitation.revokedTime
    ? 'revoked'
    : 'pending'

// Who may invite: only Admins, any User directly, or any User through a
// Nomination an Admin approves. Mods invite directly under every policy.
export const INVITATION_POLICIES = ['admins', 'users', 'approval'] as const
export type InvitationPolicy = (typeof INVITATION_POLICIES)[number]

export type InvitationSettings = {
  policy: InvitationPolicy
  // The Mana an Invitation from a Mod or User, or an approved Nomination,
  // starts its User with. Admins choose their own Invitations' amount.
  startingMana: number
}

export const DEFAULT_INVITATION_SETTINGS: InvitationSettings = {
  policy: 'admins',
  startingMana: STARTING_BALANCE,
}

/**
 * How a User may bring someone in: an Admin with any amount and role, a
 * direct Invitation with the instance's starting Mana, a Nomination for an
 * Admin to decide, or not at all.
 */
export const INVITE_MODES = ['admin', 'direct', 'nominate'] as const
export type InviteMode = (typeof INVITE_MODES)[number] | null

export function inviteModeFor(
  role: UserRole | null | undefined,
  policy: InvitationPolicy
): InviteMode {
  if (role === 'admin') return 'admin'
  if (role === 'mod') return 'direct'
  if (policy === 'users') return 'direct'
  if (policy === 'approval') return 'nominate'
  return null
}

// A User's request that an Admin invite an email address. It lets no one
// sign in until an Admin approves it, which creates an Invitation.
export type InvitationNomination = {
  id: string
  email: string
  nominatedById: string
  createdTime: number
  decidedTime: number | null
  decidedById: string | null
  decision: 'approved' | 'declined' | 'withdrawn' | null
  invitationId: string | null
}

export type NominationStatus = 'pending' | 'approved' | 'declined' | 'withdrawn'

export const nominationStatus = (
  nomination: InvitationNomination
): NominationStatus => nomination.decision ?? 'pending'

/** What `create-invitation` made, as the caller's InviteMode decided. */
export type CreateInvitationResult =
  | { kind: 'invitation'; invitation: InvitationCreateResult }
  | { kind: 'nomination'; nomination: InvitationNomination }
