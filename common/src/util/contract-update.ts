import { keyBy } from 'lodash'

import type { Answer } from 'common/answer'
import { withNewerResolution } from 'common/api/answer-resolution'
import type { Contract } from 'common/contract'

/**
 * Whether a read of a market is older than the one a page holds: one from
 * before a write the held read includes (Contract.revision), or one as new
 * whose answers were read at an older revision (Contract.answersRevision), as
 * a market from a list, with the stored copy of its answers, can be. Answers
 * read at no known revision are the oldest.
 */
export const isOlderMarketRead = (
  read: Pick<Partial<Contract>, 'revision' | 'answersRevision'>,
  held: Pick<Partial<Contract>, 'revision' | 'answersRevision'>
) =>
  typeof read.revision === 'number' &&
  typeof held.revision === 'number' &&
  (read.revision < held.revision ||
    (read.revision === held.revision &&
      (read.answersRevision ?? -1) < (held.answersRevision ?? -1)))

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
