import type { Env } from 'shared/runtime/env'
import { queue, scheduled } from './background'
import { createFetchHandler } from './fetch'

export { Realtime, WriteCoordinator } from './durable-objects'
export { JobWorkflow } from './background'

const fetchApp = createFetchHandler(() =>
  import('open-next-worker').then((module) => module.default)
)

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url)
    if (
      url.protocol === 'http:' &&
      env.INSTANCE_URL === `https://${url.host}`
    ) {
      url.protocol = 'https:'
      return Response.redirect(url.href, 308)
    }
    return fetchApp(request, env, ctx)
  },
  scheduled,
  queue,
} satisfies ExportedHandler<Env>
