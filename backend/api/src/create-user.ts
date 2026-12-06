import { onboardUser } from 'shared/auth/onboard'
import { getDb } from 'shared/runtime/db'
import type { APIHandler } from './helpers/api-handler'

export const createuser: APIHandler<'createuser'> = async (props, auth) =>
  onboardUser(getDb(), auth.uid, props)
