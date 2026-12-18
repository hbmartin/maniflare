import type { Answer } from 'common/answer'
import { APIError } from './utils'

type ResolvedAnswer = Pick<Answer, 'resolution' | 'resolutionProbability'>

export function alreadyResolvedAnswerError(answer: Answer, marketResolved: boolean) {
  const message = marketResolved
    ? 'This market has already resolved'
    : `${answer.id} answer is already resolved`
  return new APIError(403, message, {
    reason: 'answer-already-resolved',
    answerId: answer.id,
    resolution: answer.resolution,
    resolutionProbability: answer.resolutionProbability,
  })
}

export function readAlreadyResolvedAnswer(
  error: APIError,
  answerId: string
): ResolvedAnswer | undefined {
  const details = error.details as
    | (ResolvedAnswer & { reason: string; answerId: string })
    | undefined
  if (
    error.code !== 403 ||
    details?.reason !== 'answer-already-resolved' ||
    details.answerId !== answerId
  )
    return
  return { resolution: details.resolution, resolutionProbability: details.resolutionProbability }
}
