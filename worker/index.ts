import type { Env } from 'shared/runtime/env'
import { createFetchHandler } from './fetch'

export { Realtime, WriteCoordinator } from './durable-objects'

export default {
  fetch: createFetchHandler(() =>
    import('open-next-worker').then((module) => module.default)
  ),
} satisfies ExportedHandler<Env>
