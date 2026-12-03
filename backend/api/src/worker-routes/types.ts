import type { APIPath } from 'common/api/schema'
import type { APIHandler } from '../helpers/api-handler'

/** Some of the API's endpoints, each with its handler. */
export type Handlers = { [N in APIPath]?: APIHandler<N> }

/** One map of every domain's endpoints. A path in two domains is a mistake. */
export function mergeHandlers(domains: Record<string, Handlers>): Handlers {
  const merged: Record<string, unknown> = {}
  const domainOf: Record<string, string> = {}
  for (const [domain, handlers] of Object.entries(domains)) {
    for (const [path, handler] of Object.entries(handlers)) {
      if (path in merged)
        throw new Error(
          `Endpoint ${path} is in both ${domainOf[path]} and ${domain}`
        )
      merged[path] = handler
      domainOf[path] = domain
    }
  }
  return merged as Handlers
}
