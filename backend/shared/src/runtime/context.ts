import { AsyncLocalStorage } from 'node:async_hooks'

import { setServerOrigin } from 'common/instance-origin'
import { setInstanceTimezoneSource } from 'common/instance-timezone'
import type { Outbox } from 'shared/realtime/outbox'
import type { Env } from './env'

// Per-request state, so code deep in a call stack can reach the bindings
// without threading `env` through every signature.
export type RuntimeContext = {
  env: Env
  waitUntil: (promise: Promise<unknown>) => void
  /** Where broadcasts go, to be sent to the Realtime object together. */
  outbox?: Outbox
  /** The origin of the request being served, for absolute links. */
  origin?: string
  /** The API, called in-process by pages rendered for this request. */
  api?: (request: Request) => Promise<Response>
  /** Set while the API serves a page's in-process call (worker/fetch.ts). */
  inProcessApi?: true
  /** Where the request reached Cloudflare, for metrics (shared/metrics.ts). */
  cf?: { colo?: string; country?: string }
  /** Set while a write-coordinator command runs (see shared/coordinator). */
  command?: CommandScope
  /** Set in the write coordinator: queues a command on its own lock. */
  coordinator?: (command: { name: string; args: unknown; uid?: string }) => Promise<unknown>
}

export type CommandScope = {
  /** Whether this command still holds the coordinator's lock. */
  holdsLock: () => boolean
  /** Work to start once the command has finished and let go of the lock. */
  after: (() => Promise<unknown>)[]
}

const storage = new AsyncLocalStorage<RuntimeContext>()

export const runWithContext = <T>(context: RuntimeContext, fn: () => T) => storage.run(context, fn)

export function getContext(): RuntimeContext {
  const context = storage.getStore()
  if (!context) throw new Error('No runtime context; run inside runWithContext')
  return context
}

/** The context, or undefined outside one (as in unit tests). */
export const tryGetContext = () => storage.getStore()

setServerOrigin(() => {
  const context = tryGetContext()
  return context?.origin || context?.env.INSTANCE_URL || undefined
})

setInstanceTimezoneSource(() => tryGetContext()?.env.INSTANCE_TIMEZONE)

export const getEnv = () => getContext().env
