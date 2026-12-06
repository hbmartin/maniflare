import { APIError, type APIHandler } from './helpers/endpoint'
import { seesUnlistedOf } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getContractFromSlugSupabase } from 'shared/utils'
import {
  getCommentsDirect,
  getUserContractComments,
} from 'shared/supabase/contract-comments'

export const getComments: APIHandler<'comments'> = async (props, auth) => {
  const { userId, contractSlug } = props

  if (!props.contractId && !contractSlug && !userId) {
    throw new APIError(400, 'You must specify a contract or user')
  }
  const contractId =
    props.contractId ??
    (contractSlug
      ? (await getContractFromSlugSupabase(contractSlug))?.id
      : undefined)
  // A slug for no market has no comments (not everyone's).
  if (contractSlug && !contractId) return []
  const pg = createSupabaseDirectClient()

  return await getCommentsDirect(pg, {
    ...props,
    contractId,
    includeUnlisted: seesUnlistedOf(auth, userId),
  })
}

export const getUserComments: APIHandler<'user-comments'> = async (props) => {
  const pg = createSupabaseDirectClient()

  return await getUserContractComments(pg, props)
}
