import type { InvitationCreateResult } from 'common/invitation'

/** What became of a new Invitation's email, for the person who made it. */
export function deliveryMessage(invitation: InvitationCreateResult) {
  switch (invitation.deliveryStatus) {
    case 'sent':
      return `Invitation emailed to ${invitation.email}.`
    case 'logged':
      return 'Invitation created. The email was written to Workers Logs.'
    case 'failed':
      return 'Invitation created. Email delivery failed. Use Re-send to try again.'
    case 'needs-admin':
      return 'Invitation created. Ask an Admin if another invitation email is needed.'
    default:
      return `Invited ${invitation.email}.`
  }
}
