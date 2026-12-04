import { APIError } from 'common/api/utils'
import type { UserRole } from 'common/user'
import type { SupabaseDirectClient } from 'shared/supabase/init'

// Roles are the users.role column: an Admin runs the instance, a Mod acts on
// other Users' content. The signed-in User's role comes with the request
// (AuthedUser.role); another User's is read with getUserRole.

/** Who is acting, with the role read from their users row. */
export type Actor = { uid: string; role: UserRole | null }

export const isAdmin = (actor: Actor | undefined) => actor?.role === 'admin'
export const isMod = (actor: Actor | undefined) => actor?.role === 'mod'
export const isAdminOrMod = (actor: Actor | undefined) =>
  isAdmin(actor) || isMod(actor)

/**
 * Whether `viewer` sees `userId`'s activity on unlisted markets in a listing
 * (their follows, likes, orders, comments, txns): only their own, or as an
 * Admin. An unlisted market is open to anyone with its link, but a listing of
 * someone else's activity mustn't hand out that link.
 */
export const seesUnlistedOf = (
  viewer: Actor | undefined,
  userId: string | undefined
) => !!viewer && (isAdmin(viewer) || (!!userId && viewer.uid === userId))

export const throwErrorIfNotMod = (actor: Actor) => {
  if (!isAdminOrMod(actor))
    throw new APIError(403, 'Only an admin or mod can do this.')
}

export const throwErrorIfNotAdmin = (actor: Actor) => {
  if (!isAdmin(actor)) throw new APIError(403, 'Only an admin can do this.')
}

/** Another User's role: null for none, or for no such User. */
export const getUserRole = async (
  pg: SupabaseDirectClient,
  userId: string
): Promise<UserRole | null> =>
  (
    await pg.oneOrNone<{ role: UserRole | null }>(
      `select role from users where id = $1`,
      [userId]
    )
  )?.role ?? null
