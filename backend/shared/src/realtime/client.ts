import type { Env } from 'shared/runtime/env'
import type { BroadcastBatch } from './hub'

/** The Realtime Durable Object's RPC interface. */
export type RealtimeStub = {
  fetch(request: Request): Promise<Response>
  broadcast(batch: BroadcastBatch): Promise<number>
  disconnectUser(uid: string, authGeneration: number): Promise<void>
  /** The Members with a socket open. */
  onlineMembers(): Promise<string[]>
}

/**
 * Set by the Worker on the upgrade it forwards to the Realtime object: the
 * User the session belongs to. Only the Worker can reach the object, and it
 * overwrites whatever the client sent.
 */
export const REALTIME_UID_HEADER = 'x-maniflare-uid'
export const REALTIME_AUTH_GENERATION_HEADER = 'x-maniflare-auth-generation'

/** The one Realtime object, which holds every websocket. */
export const realtimeStub = (env: Pick<Env, 'REALTIME'>) =>
  env.REALTIME.get(env.REALTIME.idFromName('global')) as unknown as RealtimeStub
