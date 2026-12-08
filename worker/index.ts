import type { QueuedEmail } from 'shared/email/send'
import type { Env } from 'shared/runtime/env'
import { queue, scheduled } from './background'
import { createFetchHandler } from './fetch'

export { Realtime, WriteCoordinator } from './durable-objects'
export { JobWorkflow } from './background'

export default {
  fetch: createFetchHandler(() =>
    import('open-next-worker').then((module) => module.default)
  ),
  scheduled,
  queue,
} satisfies ExportedHandler<Env, QueuedEmail>
