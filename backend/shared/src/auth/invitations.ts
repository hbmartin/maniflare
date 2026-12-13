import { APIError } from 'common/api/utils'
import type {
  Invitation,
  InvitationCreateResult,
  InvitationSendResult,
} from 'common/invitation'
import { randomHex } from 'common/util/random'
import { DAY_MS, MINUTE_MS } from 'common/util/time'
import { DbError, type Queryable } from 'shared/db/client'
import { NOW_MS } from 'shared/db/sql'
import { log } from 'shared/monitoring/log'
import type { Env } from 'shared/runtime/env'
import { deliverInvitation } from './delivery'
import { discardInvitationLink, issueInvitationLink } from './invitation-link'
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

const enrolledEmailFromSql = (emailSql: string) =>
  `from auth_user a join users u on u.id = a.id where a.email = ${emailSql}`
export const enrolledEmailSql = `select 1 ${enrolledEmailFromSql('$1')}`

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
    `select u.deactivated_time ${enrolledEmailFromSql('$1')}`,
    [normalizeEmail(email)]
  )
  if (!user) return
  if (opts.neutral) throw new APIError(403, NEUTRAL_REFUSAL)
  if (user.deactivated_time)
    throw new APIError(403, 'That email belongs to a deactivated User')
  throw new APIError(403, 'That email already belongs to a User')
}

const retryAtSql = `max(
  coalesce(last_delivery_attempt_time, 0) + ${MINUTE_MS},
  coalesce(last_sent_time, 0) + ${DAY_MS},
  coalesce(delivery_retry_not_before_at, 0)
)`

const unresolvedRetryAtSql = `coalesce(last_delivery_attempt_time, 0) + ${DAY_MS}`
const revokedDeliveryFloorSql = `max(
  coalesce(delivery_retry_not_before_at, 0), ${unresolvedRetryAtSql}
)`

// While a revoked Invitation still has an unresolved send, count the attempt
// as possibly delivered. Settlement carries that floor into the stored wait.
const reinviteAtSql = `max(${retryAtSql}, case
  when delivery_attempt_token is not null then ${unresolvedRetryAtSql}
  else 0 end)`

const selfServeInvitationDecisionSql = `with cooldown as (
  select max(${reinviteAtSql}) as retry_at from invitations
  where invited_by_id = $(invitedById) and email = $(email)
    and revoked_time is not null
), decision as (
  select case
    when u.id is null or u.deactivated_time is not null then 'deactivated'
    when $(checkPostingBan) and ${hasActivePostingBanSql(
      '$(invitedById)',
      '$(now)'
    )}
      then 'banned'
    when $(expectedMode) is not null
      and ${inviteModeCaseSql('u')} is not $(expectedMode) then 'mode'
    when exists (select 1 ${enrolledEmailFromSql('$(email)')})
      or exists (
        select 1 from invitations where email = $(email)
          and accepted_time is null and revoked_time is null
      ) then 'occupied'
    when cooldown.retry_at > $(now) then 'cooldown'
    else 'eligible'
  end as status, cooldown.retry_at as "retryAt"
  from cooldown left join users u on u.id = $(invitedById)
)`

type InvitationCreateDecision =
  | { status: 'cooldown'; retryAt: number }
  | {
      status:
        | 'banned'
        | 'created'
        | 'deactivated'
        | 'eligible'
        | 'mode'
        | 'occupied'
    }

function throwInvitationRefusal(decision: InvitationCreateDecision): never {
  switch (decision.status) {
    case 'deactivated':
      throw new APIError(403, 'This account is deactivated')
    case 'banned':
      throw new APIError(403, 'You are banned from inviting')
    case 'mode':
      throw invitationModeChanged()
    case 'occupied':
      throw new APIError(403, NEUTRAL_REFUSAL)
    case 'cooldown':
      throw new APIError(
        429,
        'You invited that email recently. Please wait before inviting it again.',
        { retryAt: decision.retryAt }
      )
    default:
      throw new APIError(409, 'Invitation state changed. Try again.')
  }
}

const insertInvitationSql = `insert into invitations
  (id, email, starting_mana, role, invited_by_id,
   last_delivery_attempt_time, delivery_attempt_token)`
const invitationValuesSql = `
  $(id), $(email), coalesce($(startingMana), ${invitationStartingManaSql}),
  $(role), $(invitedById),
  case when $(deliveryAttemptToken) is not null then ${NOW_MS} end,
  $(deliveryAttemptToken)`

export async function createInvitation(
  db: Queryable,
  invitedById: string,
  props: { email: string; startingMana?: number; role?: 'admin' | 'mod' },
  opts: InvitationActorOptions & {
    neutral?: boolean
    deliveryAttemptToken?: string
    /** A User's or Mod's own invite, subject to their revoked invites' cooldown. */
    selfServe?: boolean
  } = {}
) {
  const id = randomHex(9)
  const email = normalizeEmail(props.email)
  const values = {
    id,
    email,
    invitedById,
    startingMana: props.startingMana,
    role: props.role,
    deliveryAttemptToken: opts.deliveryAttemptToken,
  }

  if (opts.selfServe) {
    // Both statements see the same state before the insert. Fix the decision
    // time for the batch so an expiring cooldown or ban can't change the result.
    const [[decision], [created]] = await db.multi<InvitationCreateDecision>(
      `${selfServeInvitationDecisionSql}
       select status, "retryAt" from decision;
       ${selfServeInvitationDecisionSql}
       ${insertInvitationSql}
       select ${invitationValuesSql} from decision where status = 'eligible'
       returning 'created' as status`,
      {
        ...values,
        expectedMode: opts.expectedMode,
        checkPostingBan: opts.checkPostingBan ?? false,
        now: Date.now(),
      }
    )
    if (!created) throwInvitationRefusal(decision)
  } else {
    await assertInvitable(db, email, opts)
    try {
      await db.tx({ mode: 'strict' }, async (tx) => {
        assertInvitationActor(tx, invitedById, opts)
        tx.assert(enrolledEmailSql, [email])
        await tx.none(
          `${insertInvitationSql} values (${invitationValuesSql})`,
          values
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
  }
  return releaseHoldOnFailure(db, id, opts.deliveryAttemptToken, () =>
    getInvitation(db, id)
  )
}

type DeliveryHoldRelease = 'released' | 'superseded' | 'unconfirmed'

/**
 * Releases this attempt's hold and optionally starts a fresh minute of cooldown.
 * If the token changed, check for a remaining hold in the same D1 batch.
 */
export async function releaseDeliveryHold(
  db: Queryable,
  id: string,
  token: string,
  { startCooldown = false }: { startCooldown?: boolean } = {}
): Promise<DeliveryHoldRelease> {
  try {
    const [[released], [current]] = await db.multi<{
      attemptToken: string | null
    }>(
      `update invitations set delivery_attempt_token = null,
         delivery_retry_not_before_at = case when revoked_time is not null
           then ${revokedDeliveryFloorSql} else delivery_retry_not_before_at end,
         last_delivery_attempt_time = case when $3 then ${NOW_MS}
           else last_delivery_attempt_time end
       where id = $1 and delivery_attempt_token = $2
       returning delivery_attempt_token as "attemptToken";
       select delivery_attempt_token as "attemptToken"
       from invitations where id = $1`,
      [id, token, startCooldown]
    )
    if (released) return 'released'
    return current?.attemptToken === null ? 'superseded' : 'unconfirmed'
  } catch (error) {
    log.error('Could not release invitation delivery hold', {
      invitationId: id,
      error: error instanceof Error ? error.name : typeof error,
    })
    return 'unconfirmed'
  }
}

/**
 * Runs a step between reserving a send and contacting the provider. If it
 * throws, no email went out, so the reservation's hold is released.
 */
export async function releaseHoldOnFailure<T>(
  db: Queryable,
  id: string,
  token: string | undefined,
  step: () => Promise<T>
) {
  try {
    return await step()
  } catch (error) {
    if (token) await releaseDeliveryHold(db, id, token)
    throw error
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

const requiresPendingInvitation = 'Only a pending invitation can be sent'
const deliveryHeld =
  'An invitation email is still being sent or delivery could not be confirmed. Ask an Admin if another email is needed.'

type ResendDecision = {
  status:
    | 'claimed'
    | 'deactivated'
    | 'banned'
    | 'missing'
    | 'closed'
    | 'policy'
    | 'held'
    | 'cooldown'
    | 'changed'
  retryAt: number | null
}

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
  const token = crypto.randomUUID()
  // The refusal reads the same D1 transaction as the claim. An Admin can
  // change the policy as soon as the batch commits.
  const [[claimed], [decision]] = await db.multi<ResendDecision>(
    `update invitations set last_delivery_attempt_time = ${NOW_MS},
       delivery_attempt_token = $3
     where id = $1 and invited_by_id = $2
       and accepted_time is null and revoked_time is null
       and delivery_attempt_token is null
       and ${retryAtSql} <= ${NOW_MS}
       and exists (
         select 1 from users u where u.id = $2 and u.deactivated_time is null
           and ${inviteModeCaseSql('u')} is not null
       )
       and not ${hasActivePostingBanSql('$2')}
     returning 'claimed' as status, null as "retryAt";
     select case
       when u.id is null or u.deactivated_time is not null then 'deactivated'
       when ${hasActivePostingBanSql('$2')} then 'banned'
       when i.id is null then 'missing'
       when i.accepted_time is not null or i.revoked_time is not null then 'closed'
       when ${inviteModeCaseSql('u')} is null then 'policy'
       when i.delivery_attempt_token is not null then 'held'
       when ${retryAtSql} > ${NOW_MS} then 'cooldown'
       else 'changed'
     end as status, ${retryAtSql} as "retryAt"
     from (select $2 as user_id) actor
     left join users u on u.id = actor.user_id
     left join invitations i on i.id = $1 and i.invited_by_id = actor.user_id`,
    [id, userId, token]
  )
  if (claimed) return sendReservedInvitation(db, env, id, signInUrl, token)

  switch (decision.status) {
    case 'deactivated':
      throw new APIError(403, 'This account is deactivated')
    case 'banned':
      throw new APIError(403, 'You are banned from inviting')
    case 'missing':
      throw new APIError(404, 'Invitation not found')
    case 'closed':
      throw new APIError(403, requiresPendingInvitation)
    case 'policy':
      throw new APIError(403, 'Only Admins can invite people here')
    case 'held':
      throw new APIError(409, deliveryHeld)
    case 'cooldown':
      throw new APIError(
        429,
        'Please wait before sending this invitation again.',
        { retryAt: decision.retryAt }
      )
    default:
      throw new APIError(409, 'Invitation state changed. Try again.')
  }
}

/**
 * An Admin can send during a cooldown or take over an unresolved delivery.
 * Reserve a day of self-serve cooldown when taking over, since acceptance
 * of the previous email may have gone unrecorded.
 */
export async function sendInvitation(
  db: Queryable,
  env: Env,
  id: string,
  signInUrl: string
): Promise<InvitationSendResult> {
  const token = crypto.randomUUID()
  const [[found], [claimed]] = await db.multi(
    `select id from invitations where id = $1;
     update invitations set last_delivery_attempt_time = ${NOW_MS},
       delivery_attempt_token = $2,
       delivery_retry_not_before_at = case when delivery_attempt_token is not null
         then max(coalesce(delivery_retry_not_before_at, 0), ${NOW_MS} + ${DAY_MS})
         else delivery_retry_not_before_at end
     where id = $1 and accepted_time is null and revoked_time is null
     returning id`,
    [id, token]
  )
  if (!claimed) {
    if (!found) throw new APIError(404, 'Invitation not found')
    throw new APIError(403, requiresPendingInvitation)
  }
  return sendReservedInvitation(db, env, id, signInUrl, token)
}

const invitationSendMessages: Record<DeliveryHoldRelease, string> = {
  released: "The invitation email couldn't be sent. Try again soon.",
  superseded: 'Invitation delivery changed. Refresh before trying again.',
  unconfirmed:
    'The invitation email could not be confirmed. An Admin can check before sending again.',
}

class InvitationSendError extends APIError {
  readonly needsAdmin: boolean

  constructor(status: DeliveryHoldRelease) {
    super(status === 'superseded' ? 409 : 503, invitationSendMessages[status])
    this.needsAdmin = status === 'unconfirmed'
  }
}

type PendingInvitation = Invitation & {
  inviterUsername: string | null
  attemptToken: string | null
}

async function readPendingInvitation(db: Queryable, id: string) {
  // The inviter's username goes in the email; a bootstrap Invitation has none.
  const found = await db.oneOrNone<PendingInvitation>(
    `select ${invitationColumns}, delivery_attempt_token as "attemptToken",
       (select u.username from users u where u.id = invitations.invited_by_id)
         as "inviterUsername"
     from invitations where id = $1`,
    [id]
  )
  if (!found) throw new APIError(404, 'Invitation not found')
  if (found.acceptedTime != null || found.revokedTime != null)
    throw new APIError(403, requiresPendingInvitation)
  return found
}

/**
 * Settles the hold this attempt reserved. An unconfirmed send keeps it.
 * If an Admin took over an earlier hold, its cooldown survives settlement.
 */
async function sendReservedInvitation(
  db: Queryable,
  env: Env,
  id: string,
  signInUrl: string,
  token: string
): Promise<InvitationSendResult> {
  let found: PendingInvitation
  let link: string
  try {
    found = await readPendingInvitation(db, id)
    if (found.attemptToken === null) throw new InvitationSendError('superseded')
    if (found.attemptToken !== token) throw new APIError(409, deliveryHeld)
    const issued = await issueInvitationLink(db, found, signInUrl, token)
    if (!issued) throw new InvitationSendError('superseded')
    link = issued
  } catch (error) {
    // Nothing was sent, so the hold this attempt reserved can go.
    const release = await releaseDeliveryHold(db, id, token)
    if (error instanceof APIError) throw error
    log.error('Could not prepare invitation before sending', {
      invitationId: id,
      error: error instanceof Error ? error.name : typeof error,
    })
    throw new InvitationSendError(release)
  }
  const { inviterUsername, attemptToken: _attemptToken, ...invitation } = found

  const deliveryStatus = await deliverInvitation(
    env,
    invitation,
    link,
    inviterUsername ?? undefined
  )
  if (deliveryStatus === 'uncertain')
    throw new InvitationSendError('unconfirmed')

  if (deliveryStatus !== 'sent') {
    if (deliveryStatus === 'refused') {
      await discardInvitationLink(db, token).catch((error: unknown) => {
        log.error('Could not discard refused invitation link', {
          invitationId: id,
          error: error instanceof Error ? error.name : typeof error,
        })
      })
    }
    const release = await releaseDeliveryHold(db, id, token, {
      startCooldown: deliveryStatus === 'refused',
    })
    if (deliveryStatus === 'logged') return { ...invitation, deliveryStatus }
    throw new InvitationSendError(release)
  }

  // Record acceptance even if an Admin started another attempt meanwhile.
  // A failed write leaves the hold in place and still reports the email sent.
  try {
    const sentInvitation = await db.one<Invitation>(
      `update invitations
       set last_sent_time = max(coalesce(last_sent_time, 0), ${NOW_MS}),
           delivery_retry_not_before_at = case
             when revoked_time is not null and delivery_attempt_token = $2
             then ${revokedDeliveryFloorSql} else delivery_retry_not_before_at end,
           delivery_attempt_token = case when delivery_attempt_token = $2
             then null else delivery_attempt_token end
       where id = $1
       returning ${invitationColumns}`,
      [id, token]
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
 * Sends an Invitation reserved at creation. The Invitation remains usable
 * for sign-in even when its email could not be sent or confirmed.
 */
export function sendNewInvitation(
  db: Queryable,
  env: Env,
  invitation: Invitation,
  signInUrl: string,
  token: string
): Promise<InvitationCreateResult> {
  return sendReservedInvitation(db, env, invitation.id, signInUrl, token).catch(
    (error: unknown) => {
      if (error instanceof InvitationSendError) {
        return {
          ...invitation,
          deliveryStatus: error.needsAdmin ? 'needs-admin' : 'failed',
        }
      }
      log.error('Could not complete invitation delivery', {
        invitationId: invitation.id,
        error: error instanceof Error ? error.name : typeof error,
      })
      return { ...invitation, deliveryStatus: 'needs-admin' }
    }
  )
}
