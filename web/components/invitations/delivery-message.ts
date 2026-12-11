import { APIError } from 'common/api/utils'
import type { InvitationCreateResult } from 'common/invitation'

/** What became of a new Invitation's email, for the person who made it. */
export function deliveryMessage(invitation: InvitationCreateResult) {
  switch (invitation.deliveryStatus) {
    case 'sent':
      return `Invitation emailed to ${invitation.email}.`
    case 'logged':
      return 'Invitation created. The email was written to Workers Logs.'
    case 'failed':
      return 'Invitation created. This attempt did not send an email. Use Re-send if another email is needed.'
    case 'needs-admin':
      return 'Invitation created. Ask an Admin if another invitation email is needed.'
    default:
      return `Invited ${invitation.email}.`
  }
}

/** When a refused email can go out, from a cooldown's 429. */
export function retryAtFrom(error: unknown) {
  if (!(error instanceof APIError) || error.code !== 429) return undefined
  return (error.details as { retryAt?: number } | undefined)?.retryAt
}
