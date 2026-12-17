import { convertAnswer, convertContract } from 'common/db/convert'
import { toMarketRowData } from 'common/api/market-row'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { contractColumnsToSelect } from 'shared/utils'
import { CPMMMultiContract, isMultiCpmm } from 'common/contract'
import { APIHandler } from './helpers/endpoint'
import { sortBy } from 'lodash'
import { readMarketRows } from './market-row-details'

export const getMarketsByIds: APIHandler<'markets-by-ids'> = ({ ids }) => readMarketsByIds(ids)

// Rows for Home's list: each Market, what its row shows, and which the
// caller holds, from one read.
export const getMarketRowSnapshots: APIHandler<'market-row-snapshots'> = async ({ ids }, auth) => {
  const { contracts, details, heldIds } = await readMarketRows(
    createSupabaseDirectClient(),
    ids,
    auth.uid
  )
  return { rows: contracts.map(toMarketRowData), heldIds, details }
}

async function readMarketsByIds(ids: string[]) {
  const pg = createSupabaseDirectClient()
  const results = await pg.multi(
    `select ${contractColumnsToSelect} from contracts
            where id in ($1:list);
            select * from answers where contract_id in ($1:list);
            `,
    [ids]
  )
  const contracts = results[0].map(convertContract)
  const answers = results[1].map(convertAnswer)
  const multiContracts = contracts.filter((c) => isMultiCpmm(c))
  for (const contract of multiContracts) {
    ;(contract as CPMMMultiContract).answers = sortBy(
      answers.filter((a) => a.contractId === contract.id),
      (a) => a.index
    )
  }
  return contracts
}
