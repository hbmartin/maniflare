import { realtimeStub } from 'shared/realtime/client'
import { getEnv } from 'shared/runtime/context'
import type { APIHandler } from './helpers/endpoint'

/** The Members with the site open right now: each has a socket to Realtime. */
export const getClubPresence: APIHandler<'club-presence'> = async () => {
  const userIds = await realtimeStub(getEnv()).onlineMembers()
  return { userIds }
}
