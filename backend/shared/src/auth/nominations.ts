import { APIError } from 'common/api/utils'
import type { InvitationNomination } from 'common/invitation'
import { randomHex } from 'common/util/random'
import { DbError, type Queryable } from 'shared/db/client'
import { NOW_MS } from 'shared/db/sql'
import { NEUTRAL_REFUSAL, assertInvitable, getInvitation } from './invitations'
import { normalizeEmail, pendingInvitation } from './membership'

// Nominations: a User asks the Admins to invite an email address. A
// Nomination lets no one sign in, which is why it has its own table rather
// than being an unapproved Invitation (ADR 0006). Approving one inserts the
// Invitation, made in the nominator's name, in the same batch.

const nominationColumns = `
  id, email, nominated_by_id as "nominatedById", created_time as "createdTime",
  decided_time as "decidedTime", decided_by_id as "decidedById", decision,
  invitation_id as "invitationId"`

export const listNominations = (db: Queryable) =>
  db.manyOrNone<InvitationNomination>(
    `select ${nominationColumns} from invitation_nominations
     order by created_time desc`
  )

/**
 * A User's Nominations, newest first. An approved one is left out: the
 * Invitation it became is among theirs.
 */
export const listMyNominations = (db: Queryable, userId: string) =>
  db.manyOrNone<InvitationNomination>(
    `select ${nominationColumns} from invitation_nominations
     where nominated_by_id = $1 and decision is not 'approved'
     order by created_time desc`,
    [userId]
  )

/** The Nomination `id`; with `nominatedById`, only if that User made it. */
export async function getNomination(
  db: Queryable,
  id: string,
  nominatedById?: string
) {
  const nomination = await db.oneOrNone<InvitationNomination>(
    `select ${nominationColumns} from invitation_nominations where id = $1`,
    [id]
  )
  if (
    !nomination ||
    (nominatedById && nomination.nominatedById !== nominatedById)
  )
    throw new APIError(404, 'Nomination not found')
  return nomination
}

/** A User's Nomination of `email`, which mustn't have an account or a pending Invitation. */
export async function createNomination(
  db: Queryable,
  nominatedById: string,
  rawEmail: string
) {
  const email = normalizeEmail(rawEmail)
  await assertInvitable(db, email, { neutral: true })
  if (await pendingInvitation(db, email))
    throw new APIError(403, NEUTRAL_REFUSAL)
  try {
    const { id } = await db.one<{ id: string }>(
      `insert into invitation_nominations (email, nominated_by_id)
       values ($1, $2) returning id`,
      [email, nominatedById]
    )
    return getNomination(db, id)
  } catch (e) {
    if (e instanceof DbError && e.code === '23505')
      throw new APIError(403, 'That email has already been nominated')
    throw e
  }
}

/**
 * Approves a pending Nomination: one batch inserts the Invitation, in the
 * nominator's name with `startingMana` and no role, and records the
 * decision. The batch aborts if another Admin decided first or the email
 * became a User's meanwhile.
 */
export async function approveNomination(
  db: Queryable,
  id: string,
  adminId: string,
  startingMana: number
) {
  const invitationId = randomHex(9)
  try {
    await db.tx({ mode: 'strict' }, async (tx) => {
      const nomination = await getNomination(tx, id)
      if (nomination.decidedTime)
        throw new APIError(403, 'Only a pending nomination can be approved')
      await assertInvitable(tx, nomination.email)
      if (await pendingInvitation(tx, nomination.email))
        throw new APIError(403, 'That email already has a pending invitation')

      await tx.none(
        `insert into invitations (id, email, starting_mana, role, invited_by_id)
         values ($1, $2, $3, null, $4)`,
        [invitationId, nomination.email, startingMana, nomination.nominatedById]
      )
      await tx.none(
        `update invitation_nominations set decided_time = ${NOW_MS},
           decided_by_id = $2, decision = 'approved', invitation_id = $3
         where id = $1 and decided_time is null`,
        [id, adminId, invitationId]
      )
      tx.assert(
        `select 1 from invitation_nominations
         where id = $1 and invitation_id is not $2`,
        [id, invitationId]
      )
      tx.assert(
        `select 1 from auth_user a join users u on u.id = a.id
         where a.email = $1`,
        [nomination.email]
      )
    })
  } catch (e) {
    if (!(e instanceof DbError)) throw e
    if (e.code === '23505')
      throw new APIError(403, 'That email already has a pending invitation')
    if (e.code === '23514') {
      const { decidedTime } = await getNomination(db, id)
      throw new APIError(
        403,
        decidedTime
          ? 'Only a pending nomination can be approved'
          : 'That email already belongs to a User'
      )
    }
    throw e
  }
  return getInvitation(db, invitationId)
}

/** Records a decision on a pending Nomination; with `nominatedById`, only that User's. */
async function closeNomination(
  db: Queryable,
  id: string,
  decision: 'declined' | 'withdrawn',
  opts: { decidedById?: string; nominatedById?: string }
) {
  const { rowCount } = await db.result(
    `update invitation_nominations
     set decided_time = ${NOW_MS}, decided_by_id = $2, decision = $3
     where id = $1 and decided_time is null
     ${opts.nominatedById ? 'and nominated_by_id = $4' : ''}`,
    [id, opts.decidedById ?? null, decision, opts.nominatedById ?? null]
  )
  if (!rowCount) {
    await getNomination(db, id, opts.nominatedById)
    throw new APIError(403, 'Only a pending nomination can be changed')
  }
  return getNomination(db, id)
}

export const declineNomination = (db: Queryable, id: string, adminId: string) =>
  closeNomination(db, id, 'declined', { decidedById: adminId })

export const withdrawNomination = (
  db: Queryable,
  id: string,
  nominatedById: string
) => closeNomination(db, id, 'withdrawn', { nominatedById })
