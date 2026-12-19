import { chunk, groupBy, sortBy } from 'lodash'

import { convertAnswer } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { SupabaseDirectClient, createSupabaseDirectClient } from 'shared/supabase/init'
import { updateContract } from 'shared/supabase/contracts'
import { MULTI_CPMM_MECHANISMS_SQL } from 'common/contract'

export async function denormalizeAnswers() {
  const pg = createSupabaseDirectClient()

  // Fetch answers modified in the last minute (plus 5 seconds)
  const oneMinuteAgo = Date.now() - 65 * 1000
  const contractIds = await pg.map(
    `
        select id from contracts
        where last_updated_time > $1
        and mechanism in ${MULTI_CPMM_MECHANISMS_SQL}
        `,
    [oneMinuteAgo],
    (r) => r.id as string
  )
  console.log('Denormalizing answers for contracts: ', contractIds)

  const contractIdChunks = chunk(contractIds, 20)
  for (const contractIdChunk of contractIdChunks) {
    await denormalizeContractAnswers(pg, contractIdChunk)
  }

  console.log('Done.')
}

const denormalizeContractAnswers = async (pg: SupabaseDirectClient, contractIds: string[]) => {
  const rows = await pg.manyOrNone<Row<'answers'>>(
    `select * from answers where contract_id in ($1:list)`,
    [contractIds]
  )
  const answersByContractId = groupBy(rows.map(convertAnswer), 'contractId')
  console.log('Got answers for chunk', contractIds)
  await Promise.all(
    Object.entries(answersByContractId).map(([contractId, answers]) => {
      const sortedAnswers = sortBy(answers, (answer) => answer.index)
      // The copy search shows, read apart from any trade or resolution: a
      // page reads its answers whole, and hears each change to them.
      return updateContract(pg, contractId, { answers: sortedAnswers }, { broadcast: false })
    })
  )
}
