import { convertAnswer } from 'common/db/convert'
import type { Row } from 'common/db/types'
import { Answer } from 'common/answer'
import { removeUndefinedProps } from 'common/util/object'
import { sortBy } from 'lodash'
import { pgp, type SupabaseDirectClient } from 'shared/supabase/init'
import { broadcastNewAnswer, broadcastUpdatedAnswers } from 'shared/websockets/helpers'
import { bulkUpdate, insert, update } from './utils'

export const getAnswer = async (pg: SupabaseDirectClient, id: string) => {
  const row = await pg.oneOrNone(`select * from answers where id = $1`, [id])
  return row ? convertAnswer(row) : null
}

// An independent multiple choice market splits liquidity added to the whole
// market equally among the answers open at that moment, as each one's pending
// subsidy: the drizzle deepens that answer's pool with it, and resolution pays
// out what's left. The provision records these answers, so a cancelled answer
// refunds exactly its share (getIndependentMultiFixedPayouts). In the write
// coordinator none of them can resolve, and pay out its subsidy, without
// this share.
/**
 * The open answers, each with an even share of `amount` added to its pending
 * subsidy and liquidity, in index order.
 */
export const withSubsidyOnOpenAnswers = (answers: Answer[], amount: number) => {
  const open = sortBy(
    answers.filter((a) => !a.resolution),
    'index'
  )
  const share = amount / open.length
  return open.map((a) => ({
    ...a,
    subsidyPool: (a.subsidyPool ?? 0) + share,
    totalLiquidity: (a.totalLiquidity ?? 0) + share,
  }))
}

/**
 * Splits `amount` evenly over a Market's open answers as their pending
 * subsidy. Takes the answers as the caller read them; stages the update and
 * returns them updated.
 */
export const addSubsidyToOpenAnswers = async (
  pg: SupabaseDirectClient,
  answers: Answer[],
  amount: number
) => {
  const updated = withSubsidyOnOpenAnswers(answers, amount)
  if (updated.length === 0) return []
  // Both columns can be null, and null plus a share is still null: the
  // provision would record an answer that got nothing.
  await pg.runStatements([
    pgp.as.format(
      `update answers
      set
        subsidy_pool = coalesce(subsidy_pool, 0) + $1,
        total_liquidity = coalesce(total_liquidity, 0) + $1
      where id in ($2:list)`,
      [amount / updated.length, updated.map((a) => a.id)]
    ),
  ])
  return updated
}

export const getAnswersForContract = async (pg: SupabaseDirectClient, contractId: string) => {
  // Answers must be sorted by index, or you get non-deterministic results
  return await pg.map(
    `select * from answers where contract_id = $1
            order by "index"`,
    [contractId],
    convertAnswer
  )
}

export type AnswerWriteOptions = {
  // Each write below is broadcast over the websocket as soon as its SQL runs.
  // Inside a transaction, pass false and broadcast the returned value once
  // the transaction has committed: one that aborts after the write would
  // otherwise announce an answer, or prices, that never existed.
  broadcast?: boolean
}

export const insertAnswer = async (
  pg: SupabaseDirectClient,
  ans: Omit<Answer, 'id'>,
  options?: AnswerWriteOptions
) => {
  const row = await insert(pg, 'answers', answerToRow(ans))
  const answer = convertAnswer(row)
  // Outside the write coordinator: with no market revision.
  if (options?.broadcast !== false) broadcastNewAnswer(answer, undefined)
  return answer
}

export const updateAnswer = async (
  pg: SupabaseDirectClient,
  answerId: string,
  data: Partial<Answer>,
  options?: AnswerWriteOptions
) => {
  const row = await update(pg, 'answers', 'id', partialAnswerToRow({ ...data, id: answerId }))
  const answer = convertAnswer(row)
  // What changed, not the row: the row as read can be older than a trade or
  // resolution a page has heard since, as an edit runs alongside them.
  if (options?.broadcast !== false) {
    // An edit, outside the write coordinator: with no market revision.
    broadcastUpdatedAnswers(answer.contractId, [{ ...data, id: answerId }], undefined)
  }
  return answer
}

export const updateAnswers = async (
  pg: SupabaseDirectClient,
  contractId: string,
  updates: (Partial<Answer> & { id: string })[],
  options?: AnswerWriteOptions
) => {
  await bulkUpdate(pg, 'answers', ['id'], updates.map(partialAnswerToRow))

  // Every caller in the write coordinator passes false, and broadcasts with
  // the market revision it wrote.
  if (options?.broadcast !== false) broadcastUpdatedAnswers(contractId, updates, undefined)
}

// Can update answers across multiple contracts.
export const bulkUpdateAnswers = async (pg: SupabaseDirectClient, updates: Partial<Answer>[]) => {
  await bulkUpdate(pg, 'answers', ['id'], updates.map(partialAnswerToRow))
}

// Reject writes that would persist a degenerate CPMM pool (a pool side <= 0 or
// non-finite). answerToRow is the single choke point every answer write passes
// through.
const assertValidAnswerPoolWrite = (answer: Pick<Partial<Answer>, 'id' | 'poolYes' | 'poolNo'>) => {
  for (const key of ['poolYes', 'poolNo'] as const) {
    const value = answer[key]
    // undefined = not being written in this (partial) update; leave it alone.
    if (value === undefined) continue
    if (typeof value !== 'number' || !isFinite(value) || value <= 0) {
      throw new Error(
        `Refusing to write degenerate answer pool for answer ${
          answer.id ?? '(no id)'
        }: ${key}=${value} (poolYes=${answer.poolYes}, poolNo=${
          answer.poolNo
        }). CPMM pool sides must be finite and > 0.`
      )
    }
  }
}

export const answerToRow = (answer: Omit<Answer, 'id'> & { id?: string }) => {
  assertValidAnswerPoolWrite(answer)
  return {
    id: answer.id,
    index: answer.index,
    contract_id: answer.contractId,
    user_id: answer.userId,
    text: answer.text,
    color: answer.color,
    pool_yes: answer.poolYes,
    pool_no: answer.poolNo,
    p: answer.p,
    prob: answer.prob,
    total_liquidity: answer.totalLiquidity,
    subsidy_pool: answer.subsidyPool,
    created_time: answer.createdTime || undefined,
    is_other: answer.isOther,
    resolution: answer.resolution,
    resolution_time: answer.resolutionTime || undefined,
    resolution_probability: answer.resolutionProbability,
    resolver_id: answer.resolverId,
    // A new answer starts at revision 0: a bulk insert writes null for a
    // value left out, and the column takes no null.
    resolution_revision: answer.resolutionRevision ?? 0,
    prob_change_day: answer.probChanges?.day,
    prob_change_week: answer.probChanges?.week,
    prob_change_month: answer.probChanges?.month,
    image_url: answer.imageUrl,
    short_text: answer.shortText,
    midpoint: answer.midpoint,
    volume: answer.volume,
  }
}

// does not convert isOther, loverUserId
export const partialAnswerToRow = (answer: Partial<Answer>) => {
  const partial: any = removeUndefinedProps({
    ...answerToRow(answer as any),
    // Only when given: an update that leaves it out keeps the revision.
    resolution_revision: answer.resolutionRevision,
  })
  delete partial.data
  return partial as Partial<Row<'answers'>>
}
