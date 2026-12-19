import { keyBy } from 'lodash'

import type { Answer } from 'common/answer'
import { withNewerResolution } from 'common/api/answer-resolution'
import type { Contract } from 'common/contract'

type MarketRead = Pick<Partial<Contract>, 'revision' | 'answersRevision' | 'answersCopyRevision'>

/**
 * The revision a market's answers were read at: from their table
 * (Contract.answersRevision), or the stored copy's (answersCopyRevision).
 */
export const answersReadAt = (market: MarketRead) =>
  market.answersRevision ?? market.answersCopyRevision

/**
 * Whether a read of a market is older than the one a page holds: one from
 * before a write the held read includes (Contract.revision), or one as new
 * whose answers were read at an older revision, as a market from a list,
 * holding the stored copy of its answers, can be. Answers read at no known
 * revision are the oldest, and a copy is older than its table read at the
 * same revision: an answer's text and color change without one.
 */
export const isOlderMarketRead = (read: MarketRead, held: MarketRead) => {
  if (typeof read.revision !== 'number' || typeof held.revision !== 'number') return false
  if (read.revision !== held.revision) return read.revision < held.revision
  const readAt = answersReadAt(read) ?? -1
  const heldAt = answersReadAt(held) ?? -1
  if (readAt !== heldAt) return readAt < heldAt
  return read.answersRevision === undefined && held.answersRevision !== undefined
}

/**
 * Whether a broadcast sent with `revision` announces a write the read of the
 * market a page holds already includes. One without a revision, from a write
 * outside the write coordinator, never is.
 */
export const isInMarketRead = (held: Pick<Partial<Contract>, 'revision'>, revision: unknown) =>
  typeof revision === 'number' && typeof held.revision === 'number' && revision <= held.revision

/**
 * Topic updates carry a committed revision so slower broadcasts cannot undo
 * them. A market's answers listed in an update keep a newer resolution the
 * page holds (Answer.resolutionRevision).
 */
export function mergeContractUpdate<C extends Pick<Contract, 'id'>>(
  current: C,
  update: Partial<Contract>
): C {
  const revision = (current as Partial<Contract>).groupSlugsRevision
  if (update.groupSlugsRevision !== undefined && update.groupSlugsRevision < (revision ?? 0))
    return current
  if (!('answers' in update && 'answers' in current)) return { ...current, ...update }
  const held = keyBy(current.answers as Answer[], 'id')
  return {
    ...current,
    ...update,
    answers: (update.answers as Answer[]).map((answer) =>
      withNewerResolution(answer, held[answer.id])
    ),
  }
}
