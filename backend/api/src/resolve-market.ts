import { sumBy, uniqBy } from 'lodash'
import { Contract, MarketContract, MultiContract, isMultiCpmm } from 'common/contract'
import { alreadyResolvedAnswerError } from 'common/api/answer-resolution'
import { getContract, getUser, log } from 'shared/utils'
import { APIError, type APIHandler, validate } from './helpers/endpoint'
import { onlyUsersWhoCanPerformAction } from './helpers/rate-limit'
import { resolveMarketHelper } from 'shared/resolve-market-helpers'
import { throwErrorIfNotMod } from 'shared/helpers/auth'
import { ValidatedAPIParams } from 'common/api/schema'
import {
  resolveBinarySchema,
  resolveMultiSchema,
  resolvePseudoNumericSchema,
} from 'common/api/market-types'
import { createSupabaseDirectClient } from 'shared/supabase/init'

export const resolveMarket: APIHandler<'market/:contractId/resolve'> = onlyUsersWhoCanPerformAction(
  'resolveMarket',
  // In the write coordinator, so no trade lands mid-resolution.
  async (props, auth, request) => resolveMarketMain(props, auth, request)
)

const resolveMarketMain: APIHandler<'market/:contractId/resolve'> = async (props, auth) => {
  const db = createSupabaseDirectClient()

  const { contractId } = props
  const contract = await getContract(db, contractId)
  if (!contract) throw new APIError(404, 'Market not found')

  const { creatorId, outcomeType } = contract
  if (outcomeType === 'STONK') {
    throw new APIError(403, 'STONK markets cannot be resolved')
  }

  const caller = await getUser(auth.uid)
  if (!caller) throw new APIError(400, "We couldn't find you. Sign in again.")
  if (caller.userDeleted) throw new APIError(403, 'Your profile has been deleted')
  if (creatorId !== auth.uid) throwErrorIfNotMod(auth)

  const creator = caller.id === creatorId ? caller : await getUser(creatorId)
  if (!creator) throw new APIError(500, "The market's creator was not found")

  // A request this market can't take is refused as such first, before
  // anything about what was already resolved.
  const resolutionParams = getResolutionParams(contract, props)

  // An independent answer already resolved says what it was resolved to,
  // even once the whole market has, so a resolver racing another can show
  // what stands. resolveMarketHelper checks again in its transaction.
  const answerId = 'answerId' in resolutionParams ? resolutionParams.answerId : undefined
  if (answerId && isMultiCpmm(contract) && !contract.shouldAnswersSumToOne) {
    const answer = contract.answers.find((a) => a.id === answerId)
    if (answer?.resolution) throw alreadyResolvedAnswerError(answer)
  }
  if (contract.resolution) throw new APIError(403, 'This market has already resolved')

  log('Resolving market ', {
    contractSlug: contract.slug,
    contractId,
    resolutionParams,
  })

  const { resolutionRevision } = await resolveMarketHelper(
    contract as MarketContract,
    caller,
    creator,
    resolutionParams
  )
  return { message: 'success', resolutionRevision }
}

function getResolutionParams(
  contract: Contract,
  props: ValidatedAPIParams<'market/:contractId/resolve'>
) {
  const { outcomeType } = contract
  const isMultiChoice = isMultiCpmm(contract)

  // Routing: independent multi (shouldAnswersSumToOne = false) resolves PER ANSWER (binary
  // schema + answerId); linked multi resolves WHOLE MARKET only (multi schema below — even
  // CHOOSE_ONE becomes a full resolutions map, never a per-answer resolve). This branch is
  // the single enforcement point of "linked answers are never individually resolved".
  // cpmm-multi-2 reserves relaxing this to allow early per-answer NO resolution of linked
  // answers (see the CPMMMulti doc comment in common/src/contract.ts) — don't add new code
  // that bakes the whole-market-only assumption into cpmm-multi-2 handling.
  if (outcomeType === 'BINARY' || (isMultiChoice && !contract.shouldAnswersSumToOne)) {
    const binaryParams = validate(resolveBinarySchema, props)
    if (binaryParams.answerId && !isMultiChoice) {
      throw new APIError(400, 'answerId field is only allowed for multiple choice markets')
    }
    if (isMultiChoice && !binaryParams.answerId) {
      throw new APIError(400, 'answerId field is required for multiple choice markets')
    }
    if (binaryParams.answerId && isMultiChoice) validateAnswerCpmm(contract, binaryParams.answerId)
    // An answer resolves partly to a percentage given, to a tenth of a
    // percent at most, as the resolver sets it and the market shows it. It
    // is put exactly on that grid, so what is recorded is what was meant.
    if (isMultiChoice && binaryParams.outcome === 'MKT') {
      const { probabilityInt } = binaryParams
      if (probabilityInt == null)
        throw new APIError(400, 'Give probabilityInt to resolve an answer partly')
      const tenths = Math.round(probabilityInt * 10)
      if (Math.abs(probabilityInt * 10 - tenths) > 1e-9)
        throw new APIError(400, 'Resolve an answer partly to a tenth of a percent at most')
      return {
        ...binaryParams,
        probabilityInt: tenths / 10,
        value: undefined,
        resolutions: undefined,
      }
    }
    return {
      ...binaryParams,
      value: undefined,
      resolutions: undefined,
    }
  } else if (outcomeType === 'PSEUDO_NUMERIC') {
    return {
      ...validate(resolvePseudoNumericSchema, props),
      resolutions: undefined,
    }
  } else if (isMultiChoice || outcomeType === 'NUMBER') {
    const cpmmMultiParams = validate(resolveMultiSchema, props)
    const { outcome } = cpmmMultiParams
    if (outcome === 'CANCEL') {
      return {
        outcome: 'CANCEL',
        resolutions: undefined,
        value: undefined,
        probabilityInt: undefined,
      }
    } else if (outcome === 'CHOOSE_ONE') {
      const { answerId } = cpmmMultiParams
      validateAnswerCpmm(contract, answerId)
      const resolutions = { [answerId]: 100 }
      return {
        outcome: answerId,
        resolutions,
        value: undefined,
        probabilityInt: undefined,
      }
    } else if (outcome === 'CHOOSE_MULTIPLE') {
      const { resolutions } = cpmmMultiParams
      resolutions.forEach(({ answerId }) => validateAnswerCpmm(contract, answerId))
      // Each answer once: the percentages below would sum to 100 with an
      // answer twice, and the map made of them would keep only one.
      if (uniqBy(resolutions, 'answerId').length !== resolutions.length)
        throw new APIError(400, 'Each answer can be resolved only once')
      const pctSum = sumBy(resolutions, ({ pct }) => pct)
      if (Math.abs(pctSum - 100) > 0.1) {
        throw new APIError(400, 'Resolution percentages must sum to 100')
      }
      return {
        outcome,
        resolutions: Object.fromEntries(resolutions.map((r) => [r.answerId, r.pct])),
        value: undefined,
        probabilityInt: undefined,
      }
    }
  }
  throw new APIError(400, `Invalid outcome type: ${outcomeType}`)
}

function validateAnswerCpmm(contract: MultiContract, answerId: string) {
  const validIds = contract.answers.map((a) => a.id)
  if (!validIds.includes(answerId)) {
    throw new APIError(403, `${answerId} is not a valid answer ID`)
  }
}
