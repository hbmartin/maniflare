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
