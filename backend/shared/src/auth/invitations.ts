import { APIError } from 'common/api/utils'
import type {
  Invitation,
  InvitationCreateResult,
  InvitationSendResult,
} from 'common/invitation'
import { DbError, type Queryable } from 'shared/db/client'
import { NOW_MS } from 'shared/db/sql'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { deliverInvitation } from './delivery'
import { normalizeEmail } from './membership'

export const invitationColumns = `
  id, email, starting_mana as "startingMana", role,
  invited_by_id as "invitedById", created_time as "createdTime",
  last_sent_time as "lastSentTime", accepted_time as "acceptedTime",
  accepted_user_id as "acceptedUserId", revoked_time as "revokedTime"`

/**
 * What a Mod or User hears for an email that has an account, deactivated or
 * not, or a pending Invitation: one answer, so it says no more than that.
 */
export const NEUTRAL_REFUSAL =
  'That email already has an account or an invitation'

export const listInvitations = (db: Queryable) =>
  db.manyOrNone<Invitation>(
    `select ${invitationColumns} from invitations order by created_time desc`
  )

/** The Invitations a User made, newest first. */
export const listMyInvitations = (db: Queryable, userId: string) =>
  db.manyOrNone<Invitation>(
    `select ${invitationColumns} from invitations where invited_by_id = $1
     order by created_time desc`,
    [userId]
  )

/** The Invitation `id`; with `invitedById`, only if that User made it. */
export const getInvitation = async (
  db: Queryable,
  id: string,
  invitedById?: string
) => {
  const invitation = await db.oneOrNone<Invitation>(
    `select ${invitationColumns} from invitations where id = $1`,
    [id]
  )
  if (!invitation || (invitedById && invitation.invitedById !== invitedById))
    throw new APIError(404, 'Invitation not found')
  return invitation
}

/**
 * Refuses an email that already belongs to a User. Only reads, so a strict
 * transaction can check before it writes. `neutral` hides whether the User
 * is deactivated, for callers who aren't Admins.
 */
export async function assertInvitable(
  db: Queryable,
  email: string,
  opts: { neutral?: boolean } = {}
) {
  const user = await db.oneOrNone<{ deactivated_time: number | null }>(
    `select u.deactivated_time from auth_user a join users u on u.id = a.id
     where a.email = $1`,
    [normalizeEmail(email)]
  )
  if (!user) return
  if (opts.neutral) throw new APIError(403, NEUTRAL_REFUSAL)
  if (user.deactivated_time)
    throw new APIError(403, 'That email belongs to a deactivated User')
  throw new APIError(403, 'That email already belongs to a User')
}

export async function createInvitation(
  db: Queryable,
  invitedById: string,
  props: { email: string; startingMana: number; role?: 'admin' | 'mod' },
  opts: { neutral?: boolean } = {}
) {
  const email = normalizeEmail(props.email)
  await assertInvitable(db, email, opts)

  try {
    const { id } = await db.one<{ id: string }>(
      `insert into invitations (email, starting_mana, role, invited_by_id)
       values ($1, $2, $3, $4) returning id`,
      [email, props.startingMana, props.role ?? null, invitedById]
    )
    return getInvitation(db, id)
  } catch (e) {
    if (e instanceof DbError && e.code === '23505')
      throw new APIError(
        403,
        opts.neutral
          ? NEUTRAL_REFUSAL
          : 'That email already has a pending invitation'
      )
    throw e
  }
}

/** Revokes a pending Invitation; with `invitedById`, only that User's. */
export async function revokeInvitation(
  db: Queryable,
  id: string,
  opts: { invitedById?: string } = {}
) {
  const { rowCount } = await db.result(
    `update invitations set revoked_time = $2
     where id = $1 and accepted_time is null and revoked_time is null
     ${opts.invitedById ? 'and invited_by_id = $3' : ''}`,
    [id, Date.now(), opts.invitedById ?? null]
  )
  if (!rowCount) {
    await getInvitation(db, id, opts.invitedById)
    throw new APIError(403, 'Only a pending invitation can be revoked')
  }
  return getInvitation(db, id)
}

/** Delivers a pending Invitation and records when the provider accepts it. */
export async function sendInvitation(
  db: Queryable,
  env: Env,
  id: string,
  signInUrl: string
): Promise<InvitationSendResult> {
  // The inviter's name goes in the email; a bootstrap Invitation has none.
  const found = await db.oneOrNone<Invitation & { inviterName: string | null }>(
    `select ${invitationColumns},
       (select u.name from users u where u.id = invitations.invited_by_id)
         as "inviterName"
     from invitations where id = $1`,
    [id]
  )
  if (!found) throw new APIError(404, 'Invitation not found')
  const { inviterName, ...invitation } = found
  if (invitation.acceptedTime || invitation.revokedTime)
    throw new APIError(403, 'Only a pending invitation can be sent')
  const deliveryStatus = await deliverInvitation(
    env,
    invitation.email,
    signInUrl,
    inviterName ?? undefined
  )
  if (deliveryStatus === 'logged') return { ...invitation, deliveryStatus }

  // The email is out: failing to record when must not make it look unsent,
  // or the Admin re-sends it.
  try {
    const sentInvitation = await db.one<Invitation>(
      `update invitations set last_sent_time = ${NOW_MS} where id = $1
       returning ${invitationColumns}`,
      [id]
    )
    return { ...sentInvitation, deliveryStatus }
  } catch (error) {
    log.error('Invitation sent; could not confirm its send time was recorded', {
      invitationId: id,
      error: error instanceof Error ? error.name : typeof error,
    })
    return { ...invitation, deliveryStatus }
  }
}

/**
 * Sends a just-made Invitation. Sending is a courtesy: the invitee can sign
 * in with their email anyway, so a failed send leaves the Invitation in
 * place to be re-sent, and says so.
 */
export function sendNewInvitation(
  db: Queryable,
  env: Env,
  invitation: Invitation,
  signInUrl: string
): Promise<InvitationCreateResult> {
  return sendInvitation(db, env, invitation.id, signInUrl).catch(
    (e: unknown) => {
      console.error('Invitation not sent', e)
      return { ...invitation, deliveryStatus: 'failed' as const }
    }
  )
}
