import { omit, pick } from 'lodash'

import type { Answer } from 'common/answer'
import type { resolution } from 'common/contract'
import { APIError } from 'common/api/utils'

/**
 * What an independent answer was resolved to, and at which of its resolution
 * revisions (Answer.resolutionRevision).
 */
export type RecordedResolution = {
  resolution: resolution
  resolutionProbability?: number
  resolutionRevision: number
}

type AlreadyResolvedDetails = RecordedResolution & {
  reason: 'answer-already-resolved'
  answerId: string
}

/**
 * The refusal to resolve an independent answer that already is. It carries
 * the outcome recorded, so a resolver racing another one can show what
 * stands instead of what it meant to send.
 */
export function alreadyResolvedAnswerError(answer: Answer) {
  const details: Partial<AlreadyResolvedDetails> = {
    reason: 'answer-already-resolved',
    answerId: answer.id,
    resolution: answer.resolution,
    resolutionProbability: answer.resolutionProbability,
    resolutionRevision: answer.resolutionRevision ?? 0,
  }
  return new APIError(403, `${answer.id} answer is already resolved`, details)
}

// What an answer's resolution is made of, besides its revision
const RESOLUTION_FIELDS = [
  'resolution',
  'resolutionTime',
  'resolutionProbability',
  'resolverId',
] as const

/**
 * An answer update as it is broadcast. One that carries the answer's
 * resolution revision says what its resolution is at that revision, so each
 * resolution field it leaves out goes as null. A page merges an update into
 * the answer it holds, and would otherwise keep a resolution since undone
 * under the newer revision. An update without the revision is a patch of
 * other fields, and goes as it is.
 */
export function withWholeResolution<T extends Partial<Answer>>(update: T): T {
  if (update.resolutionRevision == null) return update
  return {
    ...update,
    ...Object.fromEntries(RESOLUTION_FIELDS.map((field) => [field, update[field] ?? null])),
  }
}

// An answer's resolution, with the revision that orders it
const RESOLUTION_STATE = [...RESOLUTION_FIELDS, 'resolutionRevision'] as const

// Whether an update of an answer was read before a newer resolve or unresolve
// of the answer than the one it holds. A copy with no revision orders nothing.
const isOlderResolution = (update: Partial<Answer>, answer: Partial<Answer>) =>
  update.resolutionRevision != null &&
  answer.resolutionRevision != null &&
  update.resolutionRevision < answer.resolutionRevision

/**
 * A broadcast update applied to an answer a page holds. One read before a
 * newer resolve or unresolve of the answer, as an edit can be, has its other
 * fields applied, and the answer keeps its resolution and revision. A
 * resolution field sent as null is cleared.
 */
export function mergeAnswerUpdate(answer: Answer, update: Partial<Answer>): Answer {
  const merged: Answer = {
    ...answer,
    ...(isOlderResolution(update, answer) ? omit(update, RESOLUTION_STATE) : update),
  }
  for (const field of RESOLUTION_FIELDS) if (merged[field] === null) merged[field] = undefined
  return merged
}

/**
 * An answer read whole again, with the resolution and revision of the one a
 * page holds instead when that one is newer.
 */
export function withNewerResolution(answer: Answer, held: Answer | undefined): Answer {
  return held && isOlderResolution(answer, held)
    ? ({ ...omit(answer, RESOLUTION_STATE), ...pick(held, RESOLUTION_STATE) } as Answer)
    : answer
}

/** The outcome recorded for `answerId`, if the error is the refusal above. */
export function readAlreadyResolvedAnswer(
  error: unknown,
  answerId: string
): RecordedResolution | undefined {
  if (!(error instanceof APIError) || error.code !== 403) return undefined
  const details = error.details as Partial<AlreadyResolvedDetails> | undefined
  if (details?.reason !== 'answer-already-resolved' || details.answerId !== answerId)
    return undefined
  if (!details.resolution || details.resolutionRevision == null) return undefined
  return {
    resolution: details.resolution,
    resolutionProbability: details.resolutionProbability,
    resolutionRevision: details.resolutionRevision,
  }
}
