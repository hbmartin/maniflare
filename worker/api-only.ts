import type { Env } from 'shared/runtime/env'
import { createFetchHandler } from './fetch'

// The Worker without the web app, for local API work (`yarn dev:api`) and the
// Worker tests. It needs no OpenNext build.

export { Realtime, WriteCoordinator } from './durable-objects'

export default {
  fetch: createFetchHandler(),
} satisfies ExportedHandler<Env>
