import { updateInvitationSettings } from 'shared/auth/invitation-settings'
import {
  createInvitation,
  listInvitations,
  revokeInvitation,
  sendInvitation,
  sendNewInvitation,
} from 'shared/auth/invitations'
import {
  approveNomination,
  declineNomination,
  getNomination,
  listNominations,
} from 'shared/auth/nominations'
import { trackAuditEvent } from 'shared/audit-events'
import { throwErrorIfNotAdmin } from 'shared/helpers/auth'
import { getContext } from 'shared/runtime/context'
import { getDb } from 'shared/runtime/db'
import type { APIHandler } from './helpers/api-handler'

// The Admins' side of membership: their own Invitations, the Invitation
// policy, and the Nominations Users make under it (ADR 0006).

export const signInUrl = (req: Request) =>
  new URL('/sign-in', req.url).toString()

export const getInvitations: APIHandler<'admin-invitations'> = async (
  _,
  auth
) => {
  throwErrorIfNotAdmin(auth)
  return listInvitations(getDb())
}

export const createInvitationHandler: APIHandler<
  'admin-create-invitation'
> = async (props, auth, req) => {
  throwErrorIfNotAdmin(auth)
  const { send, ...invitation } = props
  const db = getDb()
  const deliveryAttemptToken = send ? crypto.randomUUID() : undefined
  const created = await createInvitation(db, auth.uid, invitation, {
    expectedMode: 'admin',
    deliveryAttemptToken,
  })
  if (!deliveryAttemptToken) return created
  return sendNewInvitation(
    db,
    getContext().env,
    created,
    signInUrl(req),
    deliveryAttemptToken
  )
}

export const revokeInvitationHandler: APIHandler<
  'admin-revoke-invitation'
> = async ({ id }, auth) => {
  throwErrorIfNotAdmin(auth)
  return revokeInvitation(getDb(), id)
}

export const sendInvitationHandler: APIHandler<
  'admin-send-invitation'
> = async ({ id }, auth, req) => {
  throwErrorIfNotAdmin(auth)
  return sendInvitation(getDb(), getContext().env, id, signInUrl(req))
}

export const updateInvitationSettingsHandler: APIHandler<
  'admin-update-invitation-settings'
> = async (props, auth) => {
  throwErrorIfNotAdmin(auth)
  const settings = await updateInvitationSettings(getDb(), props)
  await trackAuditEvent(
    auth.uid,
    'update invitation settings',
    undefined,
    undefined,
    props
  )
  return settings
}

export const getNominations: APIHandler<'admin-nominations'> = async (
  _,
  auth
) => {
  throwErrorIfNotAdmin(auth)
  return listNominations(getDb())
}

export const decideNomination: APIHandler<'admin-decide-nomination'> = async (
  { id, decision },
  auth,
  req
) => {
  throwErrorIfNotAdmin(auth)
  const db = getDb()
  if (decision === 'declined') {
    const nomination = await declineNomination(db, id, auth.uid)
    await trackAuditEvent(
      auth.uid,
      'decline nomination',
      undefined,
      undefined,
      {
        nominationId: id,
      }
    )
    return { nomination }
  }

  const deliveryAttemptToken = crypto.randomUUID()
  const created = await approveNomination(
    db,
    id,
    auth.uid,
    deliveryAttemptToken
  )
  await trackAuditEvent(auth.uid, 'approve nomination', undefined, undefined, {
    nominationId: id,
    invitationId: created.id,
  })
  const invitation = await sendNewInvitation(
    db,
    getContext().env,
    created,
    signInUrl(req),
    deliveryAttemptToken
  )
  return { nomination: await getNomination(db, id), invitation }
}
