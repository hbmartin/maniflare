import type { EmailJob } from 'shared/email/send'
import type { Env } from 'shared/runtime/env'
import { queue, scheduled } from './background'
import { createFetchHandler } from './fetch'

// The Worker without the web app, for local API work (`yarn dev:api`) and the
// Worker tests. It needs no OpenNext build.

export { Realtime, WriteCoordinator } from './durable-objects'
export { JobWorkflow } from './background'

export default {
  fetch: createFetchHandler(),
  scheduled,
  queue,
} satisfies ExportedHandler<Env, EmailJob>
