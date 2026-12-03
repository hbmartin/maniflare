import { type User } from 'common/user'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { addNewUserToLeague } from 'shared/generate-leagues'

export const onCreateUser = async (user: User) => {
  const pg = createSupabaseDirectClient()
  await addNewUserToLeague(pg, user.id)
}
