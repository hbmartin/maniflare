import { APIError } from 'common/api/utils'
import { randomString } from 'common/util/random'
import * as compression from 'compression'
import * as cors from 'cors'
import * as express from 'express'
import { ErrorRequestHandler, RequestHandler } from 'express'
import { withMonitoringContext } from 'shared/monitoring/context'
import { log } from 'shared/utils'
import { addOldRoutes } from './old-routes'
import { healthzLive, healthzReady } from './healthz'

export const allowCorsUnrestricted: RequestHandler = cors({
  origin: '*',
  maxAge: 86400, // 24 hours
})

const ignoredEndpoints = ['/v0/user/by-id/']

const requestMonitoring: RequestHandler = (req, res, next) => {
  const traceContext = req.get('X-Cloud-Trace-Context')
  const traceId = traceContext ? traceContext.split('/')[0] : randomString(12)
  const { method, path: endpoint, url } = req
  const baseEndpoint = getBaseName(endpoint)
  const context = { endpoint, traceId, baseEndpoint }
  withMonitoringContext(context, () => {
    if (method == 'OPTIONS') {
      next()
      return
    }
    const isLocalhost = req.get('host')?.includes('localhost')
    if (!isLocalhost) {
      log(`${method} ${url} ${process.env.PORT}`)
    } else if (!ignoredEndpoints.some((e) => endpoint.startsWith(e))) {
      log(`${method} ${url}`)
    }
    next()
  })
}

const getBaseName = (path: string) => {
  const parts = path.split('/').filter(Boolean)
  if (parts.length < 2) return path
  const base = parts[1]
  if (parts.length === 2) return `/${base}`
  const specificPaths = ['bet', 'user', 'group', 'market']
  if (specificPaths.includes(base)) {
    return `/${base}/*`
  }
  return base
}

// Postgres error codes for transactions that were aborted and rolled back under
// contention. Both are already treated as retryable inside runTransactionWithRetries;
// these are the ones that escape after its retry budget is exhausted.
const RETRYABLE_PG_ERROR_CODES = new Set([
  '40001', // serialization_failure
  '40P01', // deadlock_detected
])

const isRetryablePgError = (error: any) =>
  typeof error?.code === 'string' && RETRYABLE_PG_ERROR_CODES.has(error.code)

export const apiErrorHandler: ErrorRequestHandler = (
  error,
  _req,
  res,
  _next
) => {
  if (error instanceof APIError) {
    log.info(error)
    if (!res.headersSent) {
      const output: { [k: string]: unknown } = { message: error.message }
      if (error.details != null) {
        output.details = error.details
      }
      res.status(error.code).json(output)
    }
  } else if (isRetryablePgError(error)) {
    // The transaction was aborted and rolled back — nothing was committed, and a
    // retry is expected to succeed. That is a 503, not a 500, and it must not leak
    // a stack trace to the client.
    log.info(`Transaction conflict (${error.code}); returning 503.`)
    if (!res.headersSent) {
      res
        .status(503)
        .json({ message: 'Transaction conflict. Please try again.' })
    }
  } else {
    // The full error (with stack) goes to the server log only. Returning the
    // stack in the response body leaked internal file paths and gave users an
    // indecipherable wall of text in place of an error message.
    log.error(error)
    if (!res.headersSent) {
      res.status(500).json({
        message:
          'An unexpected error occurred. Please try again, and report it if it persists.',
      })
    }
  }
}

export const app = express()

// Infra health checks, registered before requestMonitoring so the LB's
// per-instance polling (every few seconds) doesn't spam request logs or inflate
// http/request_count. These are unauthenticated and intentionally trivial.
app.get('/healthz/live', healthzLive)
app.get('/healthz/ready', healthzReady)

app.use(compression())
app.use(requestMonitoring)

app.options('*', allowCorsUnrestricted)

// The typed endpoints in ./routes are served by the Worker's Hono app
// (./hono/app.ts) as each is ported to D1. Express serves only the untyped
// routes until Phase 2 of the Cloudflare port moves them into the schema.
addOldRoutes(app)
