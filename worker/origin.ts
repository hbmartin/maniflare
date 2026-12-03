import type { Env } from 'shared/runtime/env'

// Where the instance is served from, for absolute links in work that has no
// request: scheduled jobs' emails, the email queue and Workflows. The
// INSTANCE_URL var says, when set. Otherwise it's the origin of a recent
// request, which each isolate records in KV the first time it serves one.

const KEY = 'instance-origin'
let recorded: string | undefined

/** Records the origin of a request served, once per isolate. */
export function rememberOrigin(
  env: Env,
  origin: string,
  waitUntil: (promise: Promise<unknown>) => void
) {
  if (env.INSTANCE_URL || recorded === origin) return
  recorded = origin
  waitUntil(
    env.KV.put(KEY, origin).catch(() => {
      recorded = undefined
    })
  )
}

/** The origin for links made without a request, if one is known. */
export const backgroundOrigin = async (env: Env) =>
  env.INSTANCE_URL || (await env.KV.get(KEY)) || undefined
