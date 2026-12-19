import { chunk, groupBy, keyBy, sortBy } from 'lodash'

import { isMultiCpmmMechanism } from 'common/contract'
import { convertAnswer } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { format } from 'shared/db/format'
import { SupabaseDirectClient, createSupabaseDirectClient } from 'shared/supabase/init'

// How many queued markets one run copies at most: the rest wait for the next
// run, a minute later.
const RUN_LIMIT = 500
const CHUNK_SIZE = 20

export async function denormalizeAnswers() {
  const pg = createSupabaseDirectClient()

  // Every market whose answers were written since the job last copied them
  // (answers_copy_queue, kept by triggers on answers), however long ago: what
  // a run leaves, failed or over its limit, the next one takes.
  const contractIds = await pg.map(
    `select contract_id from answers_copy_queue order by contract_id limit $1`,
    [RUN_LIMIT],
    (r) => r.contract_id as string
  )
  console.log('Denormalizing answers for contracts: ', contractIds)

  for (const contractIdChunk of chunk(contractIds, CHUNK_SIZE)) {
    await denormalizeContractAnswers(pg, contractIdChunk)
  }

  console.log('Done.')
}

type Queued = { contract_id: string; writes: number }
type Market = { id: string; revision: number; mechanism: string | null }

const denormalizeContractAnswers = async (pg: SupabaseDirectClient, contractIds: string[]) => {
  // What each market was queued for, its revision and its answers, in one
  // batch: each copy is labelled with the revision it was read at, and comes
  // off the queue only if no write came after the read.
  const [queued, markets, rows] = (await pg.multi(
    `select contract_id, writes from answers_copy_queue where contract_id in ($1:list);
     select id, revision, mechanism from contracts where id in ($1:list);
     select * from answers where contract_id in ($1:list)`,
    [contractIds]
  )) as [Queued[], Market[], Row<'answers'>[]]
  const marketsById = keyBy(markets, 'id')
  const answersByContractId = groupBy(rows.map(convertAnswer), 'contractId')
  console.log('Got answers for chunk', contractIds)

  const writes = queued.flatMap(({ contract_id: id, writes }) => {
    const taken = format(`delete from answers_copy_queue where contract_id = $1 and writes = $2`, [
      id,
      writes,
    ])
    const market = marketsById[id]
    if (!market?.mechanism || !isMultiCpmmMechanism(market.mechanism)) return [taken]
    const answers = sortBy(answersByContractId[id] ?? [], (answer) => answer.index)
    // The copy search shows, read apart from any trade or resolution, and
    // the revision it was read at (Contract.answersCopyRevision): a page that
    // holds it takes the answers' broadcasts only from after it. This job is
    // the copy's only writer, so the two agree, and a copy never replaces one
    // read at a later revision. No page hears of it.
    return [
      format(
        `update contracts
          set data = json_set(data, '$.answers', json($2), '$.answersCopyRevision', $3)
          where id = $1 and coalesce(data ->> '$.answersCopyRevision', -1) <= $3`,
        [id, JSON.stringify(answers), market.revision]
      ),
      taken,
    ]
  })
  // One batch: a market comes off the queue exactly when its copy is written.
  await pg.runStatements(writes)
}
