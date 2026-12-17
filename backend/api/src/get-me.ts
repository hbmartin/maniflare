import { APIError } from 'common/api/utils'
import { getDb } from 'shared/runtime/db'
import type { Row } from 'common/db/types'
import { fullUserFromRow } from 'shared/users/convert'
import type { APIHandler } from './helpers/api-handler'

export const getMe: APIHandler<'me'> = async (_, auth) => {
  const row = await getDb().oneOrNone<Row<'users'>>(`select * from users where id = $1`, [auth.uid])
  if (!row) throw new APIError(404, "We couldn't find you. Sign in again.")
  return fullUserFromRow(row)
}
