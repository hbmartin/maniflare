import { APIError } from 'common/api/utils'
import { inviteModeFor, type InviteMode } from 'common/invitation'
import {
  getInvitationSettings,
  invitationModeChanged,
} from 'shared/auth/invitation-settings'
import {
  NEUTRAL_REFUSAL,
  createInvitation,
  listMyInvitations,
  resendOwnInvitation,
  revokeInvitation,
  sendNewInvitation,
} from 'shared/auth/invitations'
import { isInitialAdminEmail } from 'shared/auth/membership'
import {
  createNomination,
  listMyNominations,
  withdrawNomination,
} from 'shared/auth/nominations'
import { trackAuditEvent } from 'shared/audit-events'
import { createNominationNotifications } from 'shared/notifications/create-invitation-notifications'
import { getContext } from 'shared/runtime/context'
import { getDb } from 'shared/runtime/db'
import { getUser } from 'shared/utils'
import { signInUrl } from './admin-invitations'
import type { APIHandler } from './helpers/api-handler'
import { throwIfBannedFromAction } from './helpers/rate-limit'

// Inviting by Mods and Users, as the Invitation policy allows (ADR 0006).
// Each attempt, made or refused, is an audit event, so Admins can see who
// tries which emails.

const audit = (userId: string, name: string, data: Record<string, unknown>) =>
  trackAuditEvent(userId, name, undefined, undefined, data)

export const getInvitationSettingsHandler: APIHandler<
  'get-invitation-settings'
> = async () => getInvitationSettings(getDb())

export const createInvitationForUser: APIHandler<'create-invitation'> = async (
  { email, expectedMode },
  auth,
  req
) => {
  const db = getDb()
  let mode: InviteMode = null
  try {
    if (auth.creds.kind === 'key')
      throw new APIError(
        403,
        'Invite people from the site, not with an API key'
      )
    await throwIfBannedFromAction(db, auth.uid, 'invite')
    const settings = await getInvitationSettings(db)
    mode = inviteModeFor(auth.role, settings.policy)
    if (!mode)
      throw new APIError(403, 'Only Admins can invite people here', {
        invitationModeChanged: true,
      })
    if (mode !== expectedMode) throw invitationModeChanged()
    const { env } = getContext()
    const actor = { expectedMode, checkPostingBan: true }

    if (mode !== 'admin' && isInitialAdminEmail(env, email))
      throw new APIError(403, NEUTRAL_REFUSAL)

    if (mode === 'nominate') {
      const nomination = await createNomination(db, auth.uid, email, actor)
      await audit(auth.uid, 'nominate invitee', {
        nominationId: nomination.id,
      })
      return {
        result: { kind: 'nomination' as const, nomination },
        continue: async () => {
          const nominator = await getUser(auth.uid, db)
          if (nominator)
            await createNominationNotifications(db, nomination, nominator)
        },
      }
    }

    const deliveryAttemptToken = crypto.randomUUID()
    const invitation = await createInvitation(
      db,
      auth.uid,
      { email },
      {
        ...actor,
        neutral: mode !== 'admin',
        selfServe: mode !== 'admin',
        deliveryAttemptToken,
      }
    )
    await audit(auth.uid, 'create invitation', { invitationId: invitation.id })
    return {
      kind: 'invitation' as const,
      invitation: await sendNewInvitation(
        db,
        env,
        invitation,
        signInUrl(req),
        deliveryAttemptToken
      ),
    }
  } catch (e) {
    if (e instanceof APIError && [403, 409, 429].includes(e.code))
      await audit(auth.uid, 'invitation refused', {
        email,
        mode,
        reason: e.message,
      })
    throw e
  }
}

export const getMyInvitations: APIHandler<'my-invitations'> = async (
  _,
  auth
) => {
  const db = getDb()
  const [settings, invitations, nominations] = await Promise.all([
    getInvitationSettings(db),
    listMyInvitations(db, auth.uid),
    listMyNominations(db, auth.uid),
  ])
  return { settings, invitations, nominations }
}

export const resendMyInvitation: APIHandler<'resend-my-invitation'> = async (
  { id },
  auth,
  req
) => {
  if (auth.creds.kind === 'key')
    throw new APIError(
      403,
      'Send invitations from the site, not with an API key'
    )
  const db = getDb()
  await throwIfBannedFromAction(db, auth.uid, 'invite')
  const invitation = await resendOwnInvitation(
    db,
    getContext().env,
    id,
    auth.uid,
    signInUrl(req)
  )
  await audit(auth.uid, 'resend own invitation', { invitationId: id })
  return invitation
}

export const revokeMyInvitation: APIHandler<'revoke-my-invitation'> = async (
  { id },
  auth
) => {
  const invitation = await revokeInvitation(getDb(), id, {
    invitedById: auth.uid,
  })
  await audit(auth.uid, 'revoke own invitation', { invitationId: id })
  return invitation
}

export const withdrawMyNomination: APIHandler<'withdraw-nomination'> = async (
  { id },
  auth
) => withdrawNomination(getDb(), id, auth.uid)
