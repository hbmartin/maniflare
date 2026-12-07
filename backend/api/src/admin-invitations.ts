import { APIError } from 'common/api/utils'
import {
  createInvitation,
  listInvitations,
  revokeInvitation,
  sendInvitation,
} from 'shared/auth/invitations'
import { getContext } from 'shared/runtime/context'
import { getDb } from 'shared/runtime/db'
import type { APIHandler } from './helpers/api-handler'

async function requireAdmin(userId: string) {
  const row = await getDb().oneOrNone<{ role: string | null }>(
    `select role from users where id = $1`,
    [userId]
  )
  if (row?.role !== 'admin') throw new APIError(403, 'Admins only')
}

const signInUrl = (req: Request) => new URL('/sign-in', req.url).toString()

export const getInvitations: APIHandler<'admin-invitations'> = async (
  _,
  auth
) => {
  await requireAdmin(auth.uid)
  return listInvitations(getDb())
}

export const createInvitationHandler: APIHandler<
  'admin-create-invitation'
> = async (props, auth, req) => {
  await requireAdmin(auth.uid)
  const { send, ...invitation } = props
  const db = getDb()
  const created = await createInvitation(db, auth.uid, invitation)
  if (!send) return created
  // Sending is a courtesy: the invitee can sign in with their email anyway,
  // so a failed send leaves the Invitation in place to be re-sent.
  const { env } = getContext()
  return sendInvitation(db, env, created.id, signInUrl(req)).catch(
    (e: unknown) => {
      console.error('Invitation not sent', e)
      return { ...created, deliveryStatus: 'failed' as const }
    }
  )
}

export const revokeInvitationHandler: APIHandler<
  'admin-revoke-invitation'
> = async ({ id }, auth) => {
  await requireAdmin(auth.uid)
  return revokeInvitation(getDb(), id)
}

export const sendInvitationHandler: APIHandler<
  'admin-send-invitation'
> = async ({ id }, auth, req) => {
  await requireAdmin(auth.uid)
  return sendInvitation(getDb(), getContext().env, id, signInUrl(req))
}
