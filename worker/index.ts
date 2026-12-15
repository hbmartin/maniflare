import type { Env } from 'shared/runtime/env'
import { queue, scheduled } from './background'
import { createFetchHandler } from './fetch'

export { Realtime, WriteCoordinator } from './durable-objects'
export { JobWorkflow } from './background'

export default {
  fetch: createFetchHandler(async () => {
    const [web, routes] = await Promise.all([
      import('open-next-worker'),
      import('next-routes-manifest'),
    ])
    return { app: web.default, routes: routes.default }
  }),
  scheduled,
  queue,
} satisfies ExportedHandler<Env>
