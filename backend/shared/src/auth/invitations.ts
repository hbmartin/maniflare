import { APIError } from 'common/api/utils'
import type {
  Invitation,
  InvitationCreateResult,
  InvitationSendResult,
} from 'common/invitation'
import { randomHex } from 'common/util/random'
import { DbError, type Queryable } from 'shared/db/client'
import { NOW_MS } from 'shared/db/sql'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { deliverInvitation } from './delivery'
import {
  assertInvitationActor,
  checkInvitationActor,
  hasActivePostingBanSql,
  invitationModeChanged,
  invitationStartingManaSql,
  inviteModeCaseSql,
  type InvitationActorOptions,
} from './invitation-settings'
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

const enrolledEmailFromSql = `from auth_user a join users u on u.id = a.id
  where a.email = $1`
export const enrolledEmailSql = `select 1 ${enrolledEmailFromSql}`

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
    `select u.deactivated_time ${enrolledEmailFromSql}`,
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
  props: { email: string; startingMana?: number; role?: 'admin' | 'mod' },
  opts: InvitationActorOptions & { neutral?: boolean; send?: boolean } = {}
) {
  const email = normalizeEmail(props.email)
  await assertInvitable(db, email, opts)
  const id = randomHex(9)

  try {
    await db.tx({ mode: 'strict' }, async (tx) => {
      assertInvitationActor(tx, invitedById, opts)
      tx.assert(enrolledEmailSql, [email])
      await tx.none(
        `insert into invitations
           (id, email, starting_mana, role, invited_by_id, last_delivery_attempt_time)
         values ($1, $2, coalesce($3, ${invitationStartingManaSql}), $4, $5,
           case when $6 then ${NOW_MS} end)`,
        [id, email, props.startingMana, props.role, invitedById, opts.send]
      )
    })
  } catch (e) {
    if (e instanceof DbError && e.code === '23505')
      throw new APIError(
        403,
        opts.neutral
          ? NEUTRAL_REFUSAL
          : 'That email already has a pending invitation'
      )
    if (e instanceof DbError && e.code === '23514') {
      await checkInvitationActor(db, invitedById, opts)
      await assertInvitable(db, email, opts)
      throw invitationModeChanged()
    }
    throw e
  }
  return getInvitation(db, id)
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

// A failed send can be retried after a minute; an email the provider took
// can go again only a day later, so an inviter can't flood the address.
const RESEND_COOLDOWN_MS = 60_000
const RESEND_AFTER_SENT_MS = 24 * 60 * 60_000
const lastDeliveryAttempt =
  'max(coalesce(last_delivery_attempt_time, 0), coalesce(last_sent_time, 0))'

/**
 * Claim one self-serve retry before contacting the provider. Only while the
 * policy still lets the inviter invite: a Nominator may re-send what an
 * Admin approved, but a User may not once the policy is 'admins'.
 */
export async function resendOwnInvitation(
  db: Queryable,
  env: Env,
  id: string,
  userId: string,
  signInUrl: string
) {
  const claimed = await db.oneOrNone<{ id: string }>(
    `update invitations set last_delivery_attempt_time = ${NOW_MS}
     where id = $1 and invited_by_id = $2
       and accepted_time is null and revoked_time is null
       and ${lastDeliveryAttempt} <= ${NOW_MS} - $3
       and coalesce(last_sent_time, 0) <= ${NOW_MS} - $4
       and exists (
         select 1 from users u where u.id = $2 and u.deactivated_time is null
           and ${inviteModeCaseSql('u')} is not null
       )
       and not ${hasActivePostingBanSql('$2')}
     returning id`,
    [id, userId, RESEND_COOLDOWN_MS, RESEND_AFTER_SENT_MS]
  )
  if (claimed) return sendInvitation(db, env, id, signInUrl, { reserved: true })

  await checkInvitationActor(db, userId, { checkPostingBan: true })
  const invitation = await getInvitation(db, id, userId)
  if (invitation.acceptedTime || invitation.revokedTime)
    throw new APIError(403, 'Only a pending invitation can be sent')

  const { mode } = await db.one<{ mode: string | null }>(
    `select ${inviteModeCaseSql('u')} as mode from users u where u.id = $1`,
    [userId]
  )
  if (!mode) throw new APIError(403, 'Only Admins can invite people here')

  const { retryAt } = await db.one<{ retryAt: number }>(
    `select max(${lastDeliveryAttempt} + $2, coalesce(last_sent_time, 0) + $3)
       as "retryAt"
     from invitations where id = $1`,
    [id, RESEND_COOLDOWN_MS, RESEND_AFTER_SENT_MS]
  )
  throw new APIError(429, 'Please wait before sending this invitation again.', {
    retryAt,
  })
}

/** Delivers a pending Invitation and records when the provider accepts it. */
export async function sendInvitation(
  db: Queryable,
  env: Env,
  id: string,
  signInUrl: string,
  { reserved }: { reserved?: boolean } = {}
): Promise<InvitationSendResult> {
  if (!reserved) {
    await db.none(
      `update invitations set last_delivery_attempt_time = ${NOW_MS}
       where id = $1 and accepted_time is null and revoked_time is null`,
      [id]
    )
  }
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
  return sendInvitation(db, env, invitation.id, signInUrl, {
    reserved: true,
  }).catch((e: unknown) => {
    console.error('Invitation not sent', e)
    return { ...invitation, deliveryStatus: 'failed' as const }
  })
}
