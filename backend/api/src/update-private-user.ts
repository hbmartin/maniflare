import { APIHandler } from './helpers/endpoint'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { updatePrivateUser as updatePrivateUserData } from 'shared/supabase/users'

export const updatePrivateUserEndpoint: APIHandler<'me/private/update'> = async (props, auth) => {
  const pg = createSupabaseDirectClient()
  await updatePrivateUserData(pg, auth.uid, props)
}
