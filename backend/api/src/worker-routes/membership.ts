import {
  createInvitationHandler,
  getInvitations,
  revokeInvitationHandler,
  sendInvitationHandler,
} from '../admin-invitations'
import { createuser } from '../create-user'
import { getMe } from '../get-me'
import type { Handlers } from './types'

// Signing in, onboarding, and the Admin's Invitations.
export const membershipHandlers: Handlers = {
  me: getMe,
  createuser,
  'admin-invitations': getInvitations,
  'admin-create-invitation': createInvitationHandler,
  'admin-revoke-invitation': revokeInvitationHandler,
  'admin-send-invitation': sendInvitationHandler,
}
