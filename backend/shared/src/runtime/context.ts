import { AsyncLocalStorage } from 'node:async_hooks'

import type { Env } from './env'

// Per-request state, so code deep in a call stack can reach the bindings
// without threading `env` through every signature.
export type RuntimeContext = {
  env: Env
  waitUntil: (promise: Promise<unknown>) => void
}

const storage = new AsyncLocalStorage<RuntimeContext>()

export const runWithContext = <T>(context: RuntimeContext, fn: () => T) =>
  storage.run(context, fn)

export function getContext(): RuntimeContext {
  const context = storage.getStore()
  if (!context) throw new Error('No runtime context; run inside runWithContext')
  return context
}

export const getEnv = () => getContext().env
