import type { APIPath } from 'common/api/schema'
import {
  createInvitationHandler,
  getInvitations,
  revokeInvitationHandler,
  sendInvitationHandler,
} from './admin-invitations'
import { createuser } from './create-user'
import { getMe } from './get-me'
import type { APIHandler } from './helpers/api-handler'

// The endpoints the Worker serves: those ported to D1 so far. Phase 2 of the
// Cloudflare port moves the rest over from ./routes domain by domain, and
// this map then takes its place.
export const workerHandlers: { [N in APIPath]?: APIHandler<N> } = {
  me: getMe,
  createuser,
  'admin-invitations': getInvitations,
  'admin-create-invitation': createInvitationHandler,
  'admin-revoke-invitation': revokeInvitationHandler,
  'admin-send-invitation': sendInvitationHandler,
}
