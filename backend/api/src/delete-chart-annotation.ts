import { APIHandler } from 'api/helpers/endpoint'
import { throwErrorIfNotMod } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'

export const deletechartannotation: APIHandler<
  'delete-chart-annotation'
> = async (props, auth) => {
  const { id } = props

  const pg = createSupabaseDirectClient()
  const res = await pg.one(
    `select creator_id from chart_annotations where id = $1`,
    [id]
  )
  if (res.creator_id !== auth.uid) await throwErrorIfNotMod(auth)
  await pg.none(`delete from chart_annotations where id = $1`, [id])

  return { success: true, id }
}
