import { keyBy } from 'lodash'

import type { Answer } from 'common/answer'
import { withNewerResolution } from 'common/api/answer-resolution'
import type { Contract } from 'common/contract'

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
