import { finishPendingDeactivations } from 'shared/auth/deactivation'
import { getEnv } from 'shared/runtime/context'
import { createSupabaseDirectClient } from 'shared/supabase/init'

// A Deactivation whose sessions or websockets couldn't be revoked at once
// (KV or the Realtime object failed) is finished here.
export const finishDeactivations = () =>
  finishPendingDeactivations(createSupabaseDirectClient(), getEnv().KV)
