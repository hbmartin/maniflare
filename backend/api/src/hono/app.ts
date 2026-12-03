import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

import type { APIPath } from 'common/api/schema'
import { APIError } from 'common/api/utils'
import { log } from 'shared/monitoring/log'
import type { APIHandler } from '../helpers/api-handler'
import { workerHandlers } from '../worker-routes'
import { getAuth, type AppEnv } from './auth'
import { registerEndpoint } from './typed-endpoint'

/** The API, mounted at /api by the Worker. */
export function createApiApp() {
  const app = new Hono<AppEnv>().basePath('/api')

  app.onError((error, c) => {
    if (error instanceof APIError) {
      const output: { message: string; details?: unknown } = {
        message: error.message,
      }
      if (error.details != null) output.details = error.details
      return c.json(output, error.code as ContentfulStatusCode)
    }
    // The stack goes to the logs only, never to the client.
    log.error(error)
    return c.json(
      {
        message:
          'An unexpected error occurred. Please try again, and report it if it persists.',
      },
      500
    )
  })

  app.notFound((c) =>
    c.json({ message: `No API route ${c.req.method} ${c.req.path}` }, 404)
  )

  app.get('/health', (c) => c.json({ ok: true }))

  app.on(['GET', 'POST'], '/auth/*', (c) => getAuth(c).handler(c.req.raw))

  for (const [name, handler] of Object.entries(workerHandlers)) {
    registerEndpoint(app, name as APIPath, handler as APIHandler<APIPath>)
  }

  return app
}
