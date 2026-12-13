import { STARTING_BALANCE } from 'common/economy'
import type { Queryable } from 'shared/db/client'
import type { Env } from 'shared/runtime/env'

// Who may sign in. Membership is by Invitation only: an email becomes a User
// when its pending Invitation is accepted at onboarding. Emails listed in
// INITIAL_ADMIN_EMAILS get an Admin Invitation on first use, which is how the
// Operator bootstraps the instance.

export type MembershipInvitation = {
  id: string
  email: string
  starting_mana: number
  role: 'admin' | 'mod' | null
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase()

const initialAdminEmails = (env: Env) =>
  (env.INITIAL_ADMIN_EMAILS ?? '').split(',').map(normalizeEmail).filter(Boolean)

/**
 * Whether `email` is one of the Operator's bootstrap Admins. Only an Admin
 * may invite it: an Invitation from anyone else would be found first at
 * sign-in and make them a User without the Admin role.
 */
export const isInitialAdminEmail = (env: Env, email: string) =>
  initialAdminEmails(env).includes(normalizeEmail(email))

export function pendingInvitation(db: Queryable, email: string) {
  return db.oneOrNone<MembershipInvitation>(
    `select id, email, starting_mana, role from invitations
     where email = $1 and accepted_time is null and revoked_time is null`,
    [normalizeEmail(email)]
  )
}

// user_id is null for an invitee who signed in but hasn't onboarded.
type Account = {
  id: string
  user_id: string | null
  deactivated_time: number | null
}

const accountByEmail = (db: Queryable, email: string) =>
  db.oneOrNone<Account>(
    `select a.id, u.id as user_id, u.deactivated_time from auth_user a
     left join users u on u.id = a.id
     where a.email = $1`,
    [normalizeEmail(email)]
  )

/** The pending Invitation for `email`, creating the bootstrap Admin one if it applies. */
export async function invitationFor(db: Queryable, env: Env, email: string) {
  const normalized = normalizeEmail(email)
  const existing = await pendingInvitation(db, normalized)
  if (existing || !initialAdminEmails(env).includes(normalized)) return existing
  if (await accountByEmail(db, normalized)) return null
  await db.none(
    `insert or ignore into invitations (email, starting_mana, role) values ($1, $2, 'admin')`,
    [normalized, STARTING_BALANCE]
  )
  return pendingInvitation(db, normalized)
}

export type SignInEligibility = 'member' | 'invited' | 'deactivated' | 'none'

/** Whether a sign-in code may be sent to `email`. */
export async function signInEligibility(
  db: Queryable,
  env: Env,
  email: string
): Promise<SignInEligibility> {
  const account = await accountByEmail(db, email)
  if (account?.user_id) return account.deactivated_time ? 'deactivated' : 'member'
  // Not yet a User (signed in once, perhaps): it's the Invitation that
  // counts, and one revoked since lets them in no more.
  return (await invitationFor(db, env, email)) ? 'invited' : 'none'
}

export async function isDeactivated(db: Queryable, userId: string) {
  const row = await db.oneOrNone<{ deactivated_time: number | null }>(
    `select deactivated_time from users where id = $1`,
    [userId]
  )
  return !!row?.deactivated_time
}
