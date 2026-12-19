import { chunk, groupBy, sortBy } from 'lodash'

import { convertAnswer } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { SupabaseDirectClient, createSupabaseDirectClient } from 'shared/supabase/init'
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
  // The markets' revisions and their answers in one batch, so each copy is
  // labelled with the revision it was read at.
  const [markets, rows] = await pg.multi(
    `select id, revision from contracts where id in ($1:list);
     select * from answers where contract_id in ($1:list)`,
    [contractIds]
  )
  const answersByContractId = groupBy((rows as Row<'answers'>[]).map(convertAnswer), 'contractId')
  console.log('Got answers for chunk', contractIds)
  const updates = (markets as { id: string; revision: number }[]).flatMap(({ id, revision }) => {
    const answers = answersByContractId[id]
    if (!answers) return []
    // The copy search shows, read apart from any trade or resolution, and
    // the revision it was read at (Contract.answersCopyRevision): a page that
    // holds it takes the answers' broadcasts only from after it. This job is
    // the copy's only writer, so the two agree, and a copy never replaces one
    // read at a later revision. No page hears of it.
    return [
      pg.none(
        `update contracts
          set data = json_set(data, '$.answers', json($2), '$.answersCopyRevision', $3)
          where id = $1 and coalesce(data ->> '$.answersCopyRevision', -1) <= $3`,
        [id, JSON.stringify(sortBy(answers, (answer) => answer.index)), revision]
      ),
    ]
  })
  await Promise.all(updates)
}
