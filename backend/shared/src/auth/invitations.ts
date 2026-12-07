import { APIError } from 'common/api/utils'
import type { Invitation, InvitationSendResult } from 'common/invitation'
import { DbError, type Queryable } from 'shared/db/client'
import { NOW_MS } from 'shared/db/sql'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { deliverInvitation } from './delivery'
import { normalizeEmail } from './membership'

const invitationColumns = `
  id, email, starting_mana as "startingMana", role,
  invited_by_id as "invitedById", created_time as "createdTime",
  last_sent_time as "lastSentTime", accepted_time as "acceptedTime",
  accepted_user_id as "acceptedUserId", revoked_time as "revokedTime"`

export const listInvitations = (db: Queryable) =>
  db.manyOrNone<Invitation>(
    `select ${invitationColumns} from invitations order by created_time desc`
  )

const getInvitation = async (db: Queryable, id: string) => {
  const invitation = await db.oneOrNone<Invitation>(
    `select ${invitationColumns} from invitations where id = $1`,
    [id]
  )
  if (!invitation) throw new APIError(404, 'Invitation not found')
  return invitation
}

export async function createInvitation(
  db: Queryable,
  invitedById: string,
  props: { email: string; startingMana: number; role?: 'admin' | 'mod' }
) {
  const email = normalizeEmail(props.email)
  const user = await db.oneOrNone<{ deactivated_time: number | null }>(
    `select u.deactivated_time from auth_user a join users u on u.id = a.id
     where a.email = $1`,
    [email]
  )
  if (user?.deactivated_time)
    throw new APIError(403, 'That email belongs to a deactivated User')
  if (user) throw new APIError(403, 'That email already belongs to a User')

  try {
    const { id } = await db.one<{ id: string }>(
      `insert into invitations (email, starting_mana, role, invited_by_id)
       values ($1, $2, $3, $4) returning id`,
      [email, props.startingMana, props.role ?? null, invitedById]
    )
    return getInvitation(db, id)
  } catch (e) {
    if (e instanceof DbError && e.code === '23505')
      throw new APIError(403, 'That email already has a pending invitation')
    throw e
  }
}

export async function revokeInvitation(db: Queryable, id: string) {
  const { rowCount } = await db.result(
    `update invitations set revoked_time = $2
     where id = $1 and accepted_time is null and revoked_time is null`,
    [id, Date.now()]
  )
  if (!rowCount) {
    await getInvitation(db, id)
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
  const invitation = await getInvitation(db, id)
  if (invitation.acceptedTime || invitation.revokedTime)
    throw new APIError(403, 'Only a pending invitation can be sent')
  const deliveryStatus = await deliverInvitation(
    env,
    invitation.email,
    signInUrl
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
