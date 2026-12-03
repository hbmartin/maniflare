import type { NextFunction, Request as ExpressRequest, Response } from 'express'
import * as admin from 'firebase-admin'

import { APIError } from 'common//api/utils'
import { getUnbannedPrivateUserByKey, log, LOCAL_ONLY } from 'shared/utils'
export { APIError } from 'common//api/utils'
export { validate } from './validate'
export type { APIHandler, AuthedUser } from './api-handler'
import type { AuthedUser } from './api-handler'

export type Json = Record<string, unknown> | Json[]
export type JsonHandler<T extends Json> = (
  req: ExpressRequest,
  res: Response
) => Promise<T>
export type AuthedHandler<T extends Json> = (
  req: ExpressRequest,
  user: AuthedUser,
  res: Response
) => Promise<T>
export type MaybeAuthedHandler<T extends Json> = (
  req: ExpressRequest,
  user: AuthedUser | undefined,
  res: Response
) => Promise<T>

type JwtCredentials = { kind: 'jwt'; data: admin.auth.DecodedIdToken }
type KeyCredentials = { kind: 'key'; data: string }
type Credentials = JwtCredentials | KeyCredentials

export const parseCredentials = async (
  req: ExpressRequest
): Promise<Credentials> => {
  // LOCAL_ONLY mode: accept X-Local-User header as trusted auth
  // Never fall through to Firebase — it isn't initialized.
  if (LOCAL_ONLY) {
    const localUserId = req.get('X-Local-User')
    if (localUserId) {
      return {
        kind: 'jwt',
        data: { user_id: localUserId } as unknown as admin.auth.DecodedIdToken,
      }
    }
    throw new APIError(401, 'Missing X-Local-User header (LOCAL_ONLY mode).')
  }

  const auth = admin.auth()
  const authHeader = req.get('Authorization')
  if (!authHeader) {
    throw new APIError(401, 'Missing Authorization header.')
  }
  const authParts = authHeader.split(' ')
  if (authParts.length !== 2) {
    throw new APIError(401, 'Invalid Authorization header.')
  }

  const [scheme, payload] = authParts
  switch (scheme) {
    case 'Bearer':
      if (payload === 'undefined') {
        throw new APIError(401, 'Firebase JWT payload undefined.')
      }
      try {
        return { kind: 'jwt', data: await auth.verifyIdToken(payload) }
      } catch (err) {
        // This is somewhat suspicious, so get it into the firebase console
        log.error('Error verifying Firebase JWT: ', { err, scheme, payload })
        throw new APIError(500, 'Error validating token.')
      }
    case 'Key':
      return { kind: 'key', data: payload }
    default:
      throw new APIError(401, 'Invalid auth scheme; must be "Key" or "Bearer".')
  }
}

export const lookupUser = async (creds: Credentials): Promise<AuthedUser> => {
  switch (creds.kind) {
    case 'jwt': {
      if (typeof creds.data.user_id !== 'string') {
        throw new APIError(401, 'JWT must contain Manifold user ID.')
      }
      return { uid: creds.data.user_id, creds: { kind: 'session' } }
    }
    case 'key': {
      const key = creds.data
      const privateUser = await getUnbannedPrivateUserByKey(key)
      if (!privateUser) {
        throw new APIError(
          401,
          'No private user exists with the provided API key.'
        )
      }
      return { uid: privateUser.id, creds: { kind: 'key' } }
    }
    default:
      throw new APIError(401, 'Invalid credential type.')
  }
}

export const jsonEndpoint = <T extends Json>(fn: JsonHandler<T>) => {
  return async (req: ExpressRequest, res: Response, next: NextFunction) => {
    try {
      res.status(200).json(await fn(req, res))
    } catch (e) {
      next(e)
    }
  }
}

export const authEndpoint = <T extends Json>(fn: AuthedHandler<T>) => {
  return async (req: ExpressRequest, res: Response, next: NextFunction) => {
    try {
      const authedUser = await lookupUser(await parseCredentials(req))
      res.status(200).json(await fn(req, authedUser, res))
    } catch (e) {
      next(e)
    }
  }
}

export const MaybeAuthedEndpoint = <T extends Json>(
  fn: MaybeAuthedHandler<T>
) => {
  return async (req: ExpressRequest, res: Response, next: NextFunction) => {
    let authUser: AuthedUser | undefined = undefined
    try {
      authUser = await lookupUser(await parseCredentials(req))
    } catch {
      // it's treated as an anon request
    }

    try {
      res.status(200).json(await fn(req, authUser, res))
    } catch (e) {
      next(e)
    }
  }
}
