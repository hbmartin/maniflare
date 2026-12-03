import type {
  APIPath,
  APIResponseOptionalContinue,
  APISchema,
  ValidatedAPIParams,
} from 'common/api/schema'

/** The signed-in User: `session` for a browser, `key` for a personal API key. */
export type AuthedUser = {
  uid: string
  creds: { kind: 'session' } | { kind: 'key' }
}

/** `req` is the Fetch API request; the Hono adapter in ../hono passes it. */
export type APIHandler<N extends APIPath> = (
  props: ValidatedAPIParams<N>,
  auth: APISchema<N> extends { authed: true }
    ? AuthedUser
    : AuthedUser | undefined,
  req: Request
) => Promise<APIResponseOptionalContinue<N>>
