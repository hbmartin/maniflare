import {
  createInvitationHandler,
  decideNomination,
  getInvitations,
  getNominations,
  revokeInvitationHandler,
  sendInvitationHandler,
  updateInvitationSettingsHandler,
} from '../admin-invitations'
import { createuser } from '../create-user'
import { getMe } from '../get-me'
import {
  createInvitationForUser,
  getInvitationSettingsHandler,
  getMyInvitations,
  resendMyInvitation,
  revokeMyInvitation,
  withdrawMyNomination,
} from '../invitations'
import type { Handlers } from './types'

// Signing in, onboarding, Invitations and Nominations, and the Invitation
// policy.
export const membershipHandlers: Handlers = {
  me: getMe,
  createuser,
  'admin-invitations': getInvitations,
  'admin-create-invitation': createInvitationHandler,
  'admin-revoke-invitation': revokeInvitationHandler,
  'admin-send-invitation': sendInvitationHandler,
  'get-invitation-settings': getInvitationSettingsHandler,
  'admin-update-invitation-settings': updateInvitationSettingsHandler,
  'create-invitation': createInvitationForUser,
  'my-invitations': getMyInvitations,
  'resend-my-invitation': resendMyInvitation,
  'revoke-my-invitation': revokeMyInvitation,
  'withdraw-nomination': withdrawMyNomination,
  'admin-nominations': getNominations,
  'admin-decide-nomination': decideNomination,
}
