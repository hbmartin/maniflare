import { chunk, groupBy, keyBy, sortBy } from 'lodash'

import { isMultiCpmmMechanism } from 'common/contract'
import type { Answer } from 'common/answer'
import { convertAnswer } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { format } from 'shared/db/format'
import { chunkedSql } from 'shared/db/write'
import { SupabaseDirectClient, createSupabaseDirectClient } from 'shared/supabase/init'

// How many queued markets one run copies at most: the rest wait for the next
// run, a minute later. A chunk takes two D1 calls, or 42 when it fails and
// each market is tried on its own: 10 chunks keep even a run where every
// chunk fails well under D1's 1,000 calls in one Worker invocation, which
// the scheduler's own bookkeeping shares.
const CHUNK_SIZE = 20
const RUN_LIMIT = 10 * CHUNK_SIZE

export async function denormalizeAnswers() {
  const pg = createSupabaseDirectClient()

  // Every market whose answers were written since the job last copied them
  // (answers_copy_queue, kept by triggers on answers), however long ago: what
  // a run leaves, failed or over its limit, the next one takes. Those whose
  // copy failed come last, so a market that keeps failing holds up no other.
  const contractIds = await pg.map(
    `select contract_id from answers_copy_queue order by failures, contract_id limit $1`,
    [RUN_LIMIT],
    (r) => r.contract_id as string
  )
  console.log('Denormalizing answers for contracts: ', contractIds)

  const failed: string[] = []
  for (const contractIdChunk of chunk(contractIds, CHUNK_SIZE)) {
    const chunkFailed: string[] = []
    try {
      await copyAnswers(pg, contractIdChunk)
    } catch {
      // One market can fail its chunk's read or batch: each again on its
      // own, so the others' copies are written. Each is read afresh rather
      // than its writes replayed, as the batch may have committed and its
      // answer lost: a replay's queue count could match a market queued
      // again since, and take it off.
      for (const id of contractIdChunk) {
        try {
          await copyAnswers(pg, [id])
        } catch (e) {
          chunkFailed.push(id)
          console.error(`Could not copy the answers of ${id}:`, e instanceof Error ? e.message : e)
        }
      }
    }
    // Counted as each chunk ends, so a run cut short keeps them.
    if (chunkFailed.length) {
      await pg.none(
        `update answers_copy_queue set failures = failures + 1 where contract_id in ($1:list)`,
        [chunkFailed]
      )
      failed.push(...chunkFailed)
    }
  }
  if (failed.length) {
    // With every other market's copy written: the run fails, so the
    // scheduler records it.
    throw new Error(`Could not copy the answers of ${failed.length} markets: ${failed.join(', ')}`)
  }

  console.log('Done.')
}

type Queued = { contract_id: string; writes: number }
type Market = { id: string; revision: number; mechanism: string | null }

const copyAnswers = async (pg: SupabaseDirectClient, contractIds: string[]) => {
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

  // One batch: a market comes off the queue exactly when its copy is written.
  await pg.runStatements(
    queued.flatMap(({ contract_id: id, writes }) =>
      marketWrites(
        id,
        writes,
        marketsById[id],
        sortBy(answersByContractId[id] ?? [], (answer) => answer.index)
      )
    )
  )
}

// SQLite's default limit on function arguments is 127; json_insert takes 1 + 2n.
const MAX_APPENDS = 60

// A market's writes: its copy, if it keeps one, and taking it off the queue.
const marketWrites = (
  id: string,
  writes: number,
  market: Market | undefined,
  answers: Answer[]
) => {
  const taken = format(
    `update answers_copy_queue set failures = 0 where contract_id = $1;
     delete from answers_copy_queue where contract_id = $1 and writes = $2`,
    [id, writes]
  )
  if (!market?.mechanism || !isMultiCpmmMechanism(market.mechanism)) return [taken]
  // The copy search shows, read apart from any trade or resolution, and the
  // revision it was read at (Contract.answersCopyRevision): a page that holds
  // it takes the answers' broadcasts only from after it. This job is the
  // copy's only writer, so the two agree, and a copy never replaces one read
  // at a later revision. No page hears of it.
  //
  // Emptied and labelled first, then the answers appended, each statement
  // under D1's limit on a statement's length: a market's answers can
  // outgrow one. The appends go only where the label is this copy's.
  const { revision } = market
  const labelled = format(
    `update contracts
      set data = json_set(data, '$.answers', json('[]'), '$.answersCopyRevision', $2)
      where id = $1 and coalesce(data ->> '$.answersCopyRevision', -1) <= $2`,
    [id, revision]
  )
  const appends = chunk(answers, MAX_APPENDS).map((group) =>
    chunkedSql(
      `update contracts set data = json_insert(data, `,
      group.map((answer) => format(`'$.answers[#]', json($1)`, [JSON.stringify(answer)])),
      ', ',
      format(`) where id = $1 and data ->> '$.answersCopyRevision' = $2`, [id, revision])
    )
  )
  return [labelled, ...appends, taken]
}
