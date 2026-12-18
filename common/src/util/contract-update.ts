import { keyBy, sortBy } from 'lodash'

import type { Answer } from 'common/answer'
import { withNewerResolution } from 'common/api/answer-resolution'
import type { Contract } from 'common/contract'

/**
 * A market read whole again, as when a page's live connection catches up on
 * what it missed. The read stands, except for what the page heard while it
 * was out: its Topics or an answer's resolution at a newer revision, with
 * the price and pending subsidy that resolution wrote (withNewerResolution),
 * and an answer added too late for it.
 */
export function reconcileContractRead<C extends Pick<Contract, 'id'>>(held: C, read: C): C {
  const heard = held as Partial<Contract>
  let reconciled = read
  if (((read as Partial<Contract>).groupSlugsRevision ?? 0) < (heard.groupSlugsRevision ?? 0))
    reconciled = {
      ...reconciled,
      groupSlugs: heard.groupSlugs,
      groupSlugsRevision: heard.groupSlugsRevision,
    }
  if (!('answers' in read && 'answers' in held)) return reconciled
  const heldAnswers = keyBy(held.answers as Answer[], 'id')
  const readAnswers = read.answers as Answer[]
  const readIds = new Set(readAnswers.map((answer) => answer.id))
  // Answers aren't deleted: one the page holds that the read lacks was added
  // after it, and heard of while it was out.
  const added = (held.answers as Answer[]).filter((answer) => !readIds.has(answer.id))
  return {
    ...reconciled,
    answers: sortBy(
      [
        ...readAnswers.map((answer) => withNewerResolution(answer, heldAnswers[answer.id])),
        ...added,
      ],
      'index'
    ),
  }
}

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
