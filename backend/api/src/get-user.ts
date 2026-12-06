import { convertUser } from 'common/db/convert'
import { toUserAPIResponse } from 'common/api/user-types'
import {
  displayUserColumns,
  toDisplayUser,
  type DisplayUserRow,
} from 'common/db/display-user'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { APIError } from 'common/api/utils'
import { APIHandler } from './helpers/endpoint'

export const getUserById: APIHandler<'user/by-id/:id'> = async (props) => {
  return getUser(props)
}

export const getUserByUsername: APIHandler<'user/:username'> = async (
  props
) => {
  return getUser(props)
}

export const getUser = async (props: { id: string } | { username: string }) => {
  const pg = createSupabaseDirectClient()
  const whereColumn = 'id' in props ? 'id' : 'username'
  const whereValue = 'id' in props ? props.id : props.username

  const result = await pg.oneOrNone(
    `select * from users where ${whereColumn} = $1`,
    [whereValue]
  )

  if (!result) throw new APIError(404, 'User not found')

  return toUserAPIResponse(convertUser(result))
}

export const getLiteUser = async (
  props: { id: string } | { username: string }
) => {
  const pg = createSupabaseDirectClient()
  const liteUser = await pg.oneOrNone<DisplayUserRow>(
    `select ${displayUserColumns()}
            from users
            where ${'id' in props ? 'id' : 'username'} = $1`,
    ['id' in props ? props.id : props.username]
  )
  if (!liteUser) throw new APIError(404, 'User not found')

  return toDisplayUser(liteUser)
}
