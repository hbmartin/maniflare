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
