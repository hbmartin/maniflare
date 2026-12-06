import {
  displayUserColumns,
  toDisplayUser,
  type DisplayUserRow,
} from 'common/db/display-user'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { type APIHandler } from './helpers/endpoint'

export const getUsersByIds: APIHandler<'users/by-id'> = async (props) => {
  const pg = createSupabaseDirectClient()
  const users = await pg.manyOrNone<DisplayUserRow>(
    `select ${displayUserColumns()} from users where id in ($1:list)`,
    [props.ids]
  )
  return users.map(toDisplayUser)
}

export const getUserBalancesByIds: APIHandler<'users/by-id/balance'> = async (
  props
) => {
  const pg = createSupabaseDirectClient()
  return await pg.manyOrNone<{ id: string; balance: number }>(
    `select id, balance from users where id in ($1:list)`,
    [props.ids]
  )
}
