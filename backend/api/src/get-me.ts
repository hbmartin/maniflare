import { APIError } from 'common/api/utils'
import { getDb } from 'shared/runtime/db'
import { fullUserFromRow, type UserRow } from 'shared/users/convert'
import type { APIHandler } from './helpers/api-handler'

export const getMe: APIHandler<'me'> = async (_, auth) => {
  const row = await getDb().oneOrNone<UserRow>(
    `select * from users where id = $1`,
    [auth.uid]
  )
  if (!row) throw new APIError(404, 'User not found')
  return fullUserFromRow(row)
}
