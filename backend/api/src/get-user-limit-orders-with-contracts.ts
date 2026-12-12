import { groupBy, uniq } from 'lodash'

import { convertBet, convertContract } from 'common/db/convert'
import type { Row } from 'common/db/types'
import type { APIHandler } from 'api/helpers/endpoint'
import { LimitBet } from 'common/bet'
import { MarketContract } from 'common/contract'
import { seesUnlistedOf } from 'shared/helpers/auth'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { contractColumnsToSelect } from 'shared/utils'

// A User's limit orders and their markets, the markets with the most recent
// orders first. Each include* flag selects those orders instead of the others
// (includeFilled: only filled ones); includeExpired includes cancelled ones.
export const getUserLimitOrdersWithContracts: APIHandler<
  'get-user-limit-orders-with-contracts'
> = async (props, auth) => {
  const { count, userId, includeExpired, includeCancelled, includeFilled } =
    props
  const pg = createSupabaseDirectClient()
  // The flags of a bet's JSON are null when absent.
  const rows = await pg.manyOrNone<Row<'contract_bets'>>(
    `select * from contract_bets
    where user_id = $1
      and (
        ($2 and expires_at <= $5)
        or (not $2 and (expires_at > $5 or expires_at is null))
      )
      and (
        ($3 and coalesce(is_filled, 0) = 1)
        or (not $3 and coalesce(is_filled, 0) = 0)
      )
      and (
        (($4 or $2) and coalesce(is_cancelled, 0) = 1)
        or (not $4 and coalesce(is_cancelled, 0) = 0)
      )
      and coalesce(is_redemption, 0) = 0
      and data ->> '$.limitProb' is not null
      and coalesce(data ->> '$.silent', 0) = 0
      and ($6 or exists (
        select 1 from contracts c
        where c.id = contract_bets.contract_id and c.visibility = 'public'
      ))
    order by created_time desc, rowid desc`,
    [
      userId,
      !!includeExpired,
      !!includeFilled,
      !!includeCancelled,
      Date.now(),
      seesUnlistedOf(auth, userId),
    ]
  )
  const contractIds = uniq(rows.map((r) => r.contract_id)).slice(0, count)
  if (contractIds.length === 0) return { bets: [], contracts: [] }

  const contracts = await pg.map(
    `select ${contractColumnsToSelect} from contracts where id in ($1:list)`,
    [contractIds],
    (r) => convertContract(r) as MarketContract
  )
  const betsByContract = groupBy(rows.map(convertBet), (b) => b.contractId)
  const found = contracts.map((c) => c.id)
  const bets = contractIds
    .filter((id) => found.includes(id))
    .flatMap((id) => betsByContract[id] as LimitBet[])
  return { bets, contracts }
}
