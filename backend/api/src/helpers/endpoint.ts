// What handlers import to declare an endpoint. Requests reach them through
// the Hono adapter (../hono/typed-endpoint.ts), which authenticates the
// caller and validates the props against common/api/schema.ts.
export { APIError } from 'common/api/utils'
export { validate } from './validate'
export type { APIHandler, AuthedUser } from './api-handler'
