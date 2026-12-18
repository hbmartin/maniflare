import { keyBy } from 'lodash'

import type { Answer } from 'common/answer'
import { withNewerResolution } from 'common/api/answer-resolution'
import type { Contract } from 'common/contract'

/**
 * A market read whole again, as when a page's live connection catches up on
 * what it missed. The read stands, except for what the page heard since at
 * a newer revision: its Topics, and an answer's resolution, with the price
 * and pending subsidy that resolution wrote (withNewerResolution).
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
  return {
    ...reconciled,
    answers: (read.answers as Answer[]).map((answer) =>
      withNewerResolution(answer, heldAnswers[answer.id])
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
