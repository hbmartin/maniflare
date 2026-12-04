import { isUserBanned } from 'common/ban-utils'
import { isMultiCpmm } from 'common/contract'
import { removeUndefinedProps } from 'common/util/object'
import { HOUR_MS } from 'common/util/time'
import { recordContractEdit } from 'shared/record-contract-edit'
import { getAnswer, updateAnswer } from 'shared/supabase/answers'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { getContract, getUser } from 'shared/utils'
import { APIError, APIHandler } from './helpers/endpoint'
import { getActiveUserBans } from './helpers/rate-limit'
import { isAdmin, isMod } from 'shared/helpers/auth'

export const editanswercpmm: APIHandler<'edit-answer-cpmm'> = async (
  props,
  auth
) => {
  const { contractId, answerId, text, color } = props

  const pg = createSupabaseDirectClient()

  // Check for bans
  const user = await getUser(auth.uid)
  if (!user) throw new APIError(404, 'User not found')
  if (user.userDeleted) throw new APIError(403, 'Your account has been deleted')
  const userBans = await getActiveUserBans(auth.uid)
  if (isUserBanned(userBans, 'marketControl') || user.isBannedFromPosting)
    throw new APIError(403, 'You are banned from editing answers')
  const contract = await getContract(pg, contractId)
  if (!contract) throw new APIError(404, 'Contract not found')

  if (!isMultiCpmm(contract))
    throw new APIError(403, 'Requires a cpmm multiple choice contract')

  const isModOrAdmin = isAdmin(auth) || isMod(auth)

  const { closeTime } = contract
  if (closeTime && Date.now() > closeTime && !isModOrAdmin)
    throw new APIError(403, 'Cannot edit answer after market closes')

  const answer = await getAnswer(pg, answerId)
  // The checks below are of this market: the answer must be one of its own.
  if (!answer || answer.contractId !== contractId)
    throw new APIError(404, 'Answer not found')

  if (answer.resolution && !isModOrAdmin)
    throw new APIError(403, 'Cannot edit answer that is already resolved')

  if (
    answer.userId === auth.uid &&
    answer.userId !== contract.creatorId &&
    !isModOrAdmin &&
    answer.createdTime < Date.now() - HOUR_MS
  )
    throw new APIError(
      403,
      'Answerer can only edit answer within 1 hour of creation'
    )

  if (
    answer.userId !== auth.uid &&
    contract.creatorId !== auth.uid &&
    !isModOrAdmin
  )
    throw new APIError(403, 'Contract owner, mod, or answer owner required')

  const update = removeUndefinedProps({ text, color })
  await updateAnswer(pg, answerId, update)

  await recordContractEdit(contract, auth.uid, ['answers'])

  return { status: 'success' }
}
