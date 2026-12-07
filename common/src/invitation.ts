// An Admin's offer of membership to an email address. It stays pending until
// the invitee signs in and picks a username, or an Admin revokes it.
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
  deliveryStatus?: InvitationDeliveryStatus | 'failed'
}

export type InvitationStatus = 'pending' | 'accepted' | 'revoked'

export const invitationStatus = (invitation: Invitation): InvitationStatus =>
  invitation.acceptedTime
    ? 'accepted'
    : invitation.revokedTime
    ? 'revoked'
    : 'pending'
