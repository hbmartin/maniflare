import { convertContract } from 'common/db/convert'
import { toMarketRowData } from 'common/api/market-row'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { withTableAnswers } from 'shared/supabase/contracts'
import { contractColumnsToSelect } from 'shared/utils'
import { APIHandler } from './helpers/endpoint'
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
  return withTableAnswers(results[0].map(convertContract), results[1])
}
