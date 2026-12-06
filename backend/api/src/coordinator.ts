import type { APIPath, ValidatedAPIParams } from 'common/api/schema'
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

// The endpoints that move mana, and the command that runs one in the write
// coordinator. The Durable Object imports this module, which loads every
// command the coordinator runs.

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

type Rule<N extends APIPath> =
  | true
  | ((props: ValidatedAPIParams<N>) => boolean)

/**
 * Endpoints the Worker runs in the write coordinator, one at a time: always,
 * or when their props say the call moves mana.
 */
const COORDINATED: { [N in APIPath]?: Rule<N> } = {
  'admin-grant-mana': true,
  // A dry run only reads.
  bet: (props) => !props.dryRun,
  'multi-bet': true,
  'bet/cancel/:betId': true,
  'market/:contractId/sell': true,
  'multi-sell': true,
  market: true,
  'market/:contractId/update': (props) =>
    props.creatorBannedFromBetting !== undefined ||
    props.visibility !== undefined,
  'market/:contractId/answer': true,
  'market/:contractId/add-liquidity': true,
  'market/:contractId/remove-liquidity': true,
  'market/:contractId/resolve': true,
  unresolve: true,
  // Cancels the User's Markets.
  'super-ban-user': true,
  managram: true,
  claimmanalink: true,
  'market/:contractId/add-bounty': true,
  'market/:contractId/award-bounty': true,
  'cancel-bounty': true,
  'claim-free-loan': true,
  'repay-loan': true,
  'market/:contractId/rebalance': true,
  // Checks the Market is resolved N/A, which unresolve changes.
  'delete-market': true,
  // Counts the vote into the poll as read.
  'cast-poll-vote': true,
}

export const isCoordinated = (name: APIPath) => name in COORDINATED

const needsCoordinator = <N extends APIPath>(
  name: N,
  props: ValidatedAPIParams<N>
) => {
  const rule = COORDINATED[name] as Rule<N> | undefined
  return rule === true || (!!rule && rule(props))
}

type EndpointCall = {
  name: APIPath
  props: unknown
  auth: AuthedUser | undefined
}

const runEndpoint = command(
  'endpoint',
  async ({ name, props, auth }: EndpointCall) => {
    const handler = workerHandlers[name] as APIHandler<APIPath> | undefined
    if (!handler || !isCoordinated(name))
      throw new APIError(404, `No coordinated endpoint ${name}`)
    const output: unknown = await handler(
      props as never,
      auth as never,
      new Request(`https://coordinator.internal/api/${name}`)
    )
    if (!hasContinue(output)) return output
    afterCommand(output.continue)
    return output.result
  }
)

/** Serves an endpoint by running its handler in the coordinator. */
export const coordinated =
  <N extends APIPath>(name: N, handler: APIHandler<N>): APIHandler<N> =>
  async (props, auth, req) => {
    if (!needsCoordinator(name, props)) return handler(props, auth, req)
    return (await runEndpoint(
      { name, props, auth },
      { uid: auth?.uid }
    )) as never
  }
