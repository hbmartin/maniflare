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

// What a resolve or unresolve writes on an answer: its resolution, with the
// revision that orders it, its price and its pending subsidy
// (resolveMarketHelper, unresolve). The price goes with the pools and p it
// is computed from, which a page also reads it from (getAnswerProbability),
// so an older copy changes none of them, and an update with a revision
// carries them all (priceInputs).
const RESOLUTION_WRITES = [
  ...RESOLUTION_FIELDS,
  'resolutionRevision',
  'prob',
  'poolYes',
  'poolNo',
  'p',
  'subsidyPool',
] as const

/**
 * The inputs a page reads an answer's price from, which a resolve or
 * unresolve sends with the answer's new revision and price, so a page holding
 * older pools never shows one price in its row and another in a position.
 */
export const priceInputs = (answer: Answer) => ({
  poolYes: answer.poolYes,
  poolNo: answer.poolNo,
  p: answer.p,
})

/**
 * The revision of a copy of an answer stored before answers had one, as a
 * market's own list of its answers can be: older than any read with one.
 */
export const UNREVISED = -1

// Whether an update sent with a revision was read before a newer resolve or
// unresolve of the answer than the one held. A patch without one, as a bet
// sends, orders nothing.
const isOlderUpdate = (update: Partial<Answer>, held: Answer) =>
  update.resolutionRevision != null &&
  held.resolutionRevision != null &&
  update.resolutionRevision < held.resolutionRevision

// Whether an answer read whole was read before a newer resolve or unresolve
// of it than the one held. A copy without a revision is older than one with.
const isOlderRead = (read: Answer, held: Answer) =>
  held.resolutionRevision != null &&
  (read.resolutionRevision ?? UNREVISED) < held.resolutionRevision

/**
 * A broadcast update applied to an answer a page holds. One read before a
 * newer resolve or unresolve of the answer, as an edit can be, has its other
 * fields applied, text or color, and the answer keeps what that resolve or
 * unresolve wrote. A resolution field sent as null is cleared.
 */
export function mergeAnswerUpdate(answer: Answer, update: Partial<Answer>): Answer {
  const merged: Answer = {
    ...answer,
    ...(isOlderUpdate(update, answer) ? omit(update, RESOLUTION_WRITES) : update),
  }
  for (const field of RESOLUTION_FIELDS) if (merged[field] === null) merged[field] = undefined
  return merged
}

/**
 * An answer read whole again, keeping what a newer resolve or unresolve of
 * the one a page holds wrote: its resolution and revision, price and pending
 * subsidy.
 */
export function withNewerResolution(answer: Answer, held: Answer | undefined): Answer {
  return held && isOlderRead(answer, held)
    ? ({ ...omit(answer, RESOLUTION_WRITES), ...pick(held, RESOLUTION_WRITES) } as Answer)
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
