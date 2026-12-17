import { createSupabaseDirectClient } from 'shared/supabase/init'
import { update } from 'shared/supabase/utils'
import { APIError, APIHandler } from './helpers/endpoint'
import { log } from 'shared/utils'
import { removeUndefinedProps } from 'common/util/object'
import { isAdmin, isMod } from 'shared/helpers/auth'

export const updategroup: APIHandler<'updategroup'> = async (props, auth) => {
  const data = props
  const pg = createSupabaseDirectClient()

  if (!isMod(auth) && !isAdmin(auth)) {
    const requester = await pg.oneOrNone(
      'select role from group_members where group_id = $1 and member_id = $2',
      [data.id, auth.uid]
    )

    if (requester?.role !== 'admin') {
      throw new APIError(403, 'You do not have permission to update this topic')
    }
  }

  if (data.name) {
    const existingName = await pg.oneOrNone(`select 1 from groups where name = $1`, [data.name])
    if (existingName) {
      throw new APIError(400, `The topic ${data.name} already exists`)
    }
  }

  log(`update group initiated by ${auth.uid}: `, Object.entries(data).flat().join(' '))

  // TODO: can't remove banner
  await update(
    pg,
    'groups',
    'id',
    removeUndefinedProps({
      id: data.id,
      name: data.name,
      // A JSON column: the text goes in as a JSON string.
      about: data.about === undefined ? undefined : JSON.stringify(data.about),
      banner_url: data.bannerUrl,
    })
  )

  return { status: 'success' }
}
