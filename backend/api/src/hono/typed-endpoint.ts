import type { Context, Hono } from 'hono'

import { API, type APIPath } from 'common/api/schema'
import { APIError, pathWithPrefix } from 'common/api/utils'
import { log } from 'shared/monitoring/log'
import { getContext } from 'shared/runtime/context'
import type { APIHandler } from '../helpers/api-handler'
import { validate } from '../helpers/validate'
import { requireMember, type AppEnv } from './auth'

// Serves an endpoint from common/api/schema.ts: validates the props from the
// query string (GET) or JSON body (POST) plus the path params, runs the
// handler as the signed-in User, and schedules any `continue` work after the
// response. Every endpoint needs a session: the instance is members-only.

/** Endpoints a signed-in invitee may call before becoming a User. */
const ONBOARDING_ENDPOINTS: APIPath[] = ['createuser']

export function registerEndpoint<N extends APIPath>(
  app: Hono<AppEnv>,
  name: N,
  handler: APIHandler<N>
) {
  const { method, props: schema } = API[name]
  const path = '/' + pathWithPrefix(name)
  app.on(method, path, async (c) => {
    const auth = await requireMember(c, ONBOARDING_ENDPOINTS.includes(name))
    const props = {
      ...(method === 'GET' ? queryProps(c) : await bodyProps(c)),
      ...c.req.param(),
    }
    const output: unknown = await handler(
      validate(schema, props),
      auth,
      c.req.raw
    )
    let result = output
    if (hasContinue(output)) {
      // The response has gone; a failure after it is logged, with the
      // endpoint, rather than lost as an unhandled rejection.
      getContext().waitUntil(
        output
          .continue()
          .catch((err) => log.error(`${name}: continuation failed`, { err }))
      )
      result = output.result
    }
    c.header('Cache-Control', 'private, no-store')
    return c.json((result ?? { success: true }) as object)
  })
}

/**
 * The query string as props, parsed as Express's query parser did: the web
 * client sends an array as repeated `key[]` entries (common/util/api.ts),
 * which become an array even with one entry, and other repeated keys
 * become arrays too.
 */
export function queryProps(c: Pick<Context, 'req'>) {
  const props: Record<string, string | string[]> = {}
  for (const [key, values] of Object.entries(c.req.queries())) {
    if (key.endsWith('[]')) props[key.slice(0, -2)] = values
    else props[key] = values.length > 1 ? values : values[0]
  }
  return props
}

async function bodyProps(c: Context): Promise<Record<string, unknown>> {
  const text = await c.req.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new APIError(400, 'The request body is not JSON')
  }
}

export const hasContinue = (
  output: unknown
): output is { result: unknown; continue: () => Promise<unknown> } =>
  !!output &&
  typeof output === 'object' &&
  'continue' in output &&
  'result' in output
