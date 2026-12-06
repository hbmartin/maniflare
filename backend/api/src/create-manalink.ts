import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError, APIHandler } from './helpers/endpoint'
import { isAdmin } from 'shared/helpers/auth'

export const createManalink: APIHandler<'manalink'> = async (props, auth) => {
  const { amount, expiresTime, maxUses, message } = props
  if (!isAdmin(auth)) {
    throw new APIError(
      403,
      `User ${auth.uid} must be an admin to perform this action.`
    )
  }
  const { id } = await createSupabaseDirectClient().one<{ id: string }>(
    `insert into manalinks (amount, creator_id, max_uses, expires_time, message)
     values ($1, $2, $3, $4, $5)
     returning id`,
    [amount, auth.uid, maxUses ?? null, expiresTime ?? null, message ?? null]
  )

  return { slug: id }
}
