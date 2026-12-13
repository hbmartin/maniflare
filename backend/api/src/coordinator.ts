import { getCoordinationPolicy, type APIPath, type ValidatedAPIParams } from 'common/api/schema'
import { APIError } from 'common/api/utils'
import { afterCommand, command } from 'shared/coordinator/commands'
// Commands defined in shared modules, loaded here so the coordinator has
// them registered before a call for one arrives.
import { awardBountyCommand } from 'shared/bounty'
import { payQuestReward } from 'shared/complete-quest-internal'
import { drizzleAnswer, drizzleMarket } from 'shared/drizzle-liquidity'
import { expireLimitOrdersCommand } from 'shared/expire-limit-orders'
import {
  addHouseSubsidyCommand,
  addHouseSubsidyToAnswerCommand,
} from 'shared/helpers/add-house-subsidy'
import { payLeaguePrizes } from 'shared/payout-leagues'
import { transferCommand } from 'shared/txn/transfer'
import type { APIHandler, AuthedUser } from './helpers/api-handler'
import { hasContinue } from './hono/typed-endpoint'
import { workerHandlers } from './worker-routes'

/**
 * The commands defined in backend/shared, named so the coordinator has every
 * one registered before it runs any. Bare imports aren't enough: shared is
 * marked side-effect free, so the bundler drops them, and a command whose
 * module only the scheduler loads would be unknown to the Durable Object.
 */
export const SHARED_COMMANDS = [
  awardBountyCommand,
  payQuestReward,
  drizzleMarket,
  drizzleAnswer,
  expireLimitOrdersCommand,
  addHouseSubsidyCommand,
  addHouseSubsidyToAnswerCommand,
  payLeaguePrizes,
  transferCommand,
]

export const isCoordinated = (name: APIPath) => !!getCoordinationPolicy(name)

const needsCoordinator = <N extends APIPath>(name: N, props: ValidatedAPIParams<N>) => {
  const policy = getCoordinationPolicy(name)
  return policy === true || (!!policy && policy(props))
}

type EndpointCall = {
  name: APIPath
  props: unknown
  auth: AuthedUser
}

const runEndpoint = command('endpoint', async ({ name, props, auth }: EndpointCall) => {
  const handler = workerHandlers[name] as APIHandler<APIPath> | undefined
  if (!handler || !needsCoordinator(name, props as never))
    throw new APIError(404, `No coordinated endpoint ${name}`)
  const output: unknown = await handler(
    props as never,
    auth,
    new Request(`https://coordinator.internal/api/${name}`)
  )
  if (!hasContinue(output)) return output
  afterCommand(output.continue)
  return output.result
})

/** Serves an endpoint by running its handler in the coordinator. */
export const coordinated =
  <N extends APIPath>(name: N, handler: APIHandler<N>): APIHandler<N> =>
  async (props, auth, req) => {
    if (!needsCoordinator(name, props)) return handler(props, auth, req)
    return (await runEndpoint({ name, props, auth }, { uid: auth.uid })) as never
  }
