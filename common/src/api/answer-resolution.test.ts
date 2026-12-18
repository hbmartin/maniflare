import { describe, expect, it } from 'vitest'

import type { Answer } from 'common/answer'
import { getAnswerProbability } from 'common/calculate'
import type { MultiContract } from 'common/contract'
import {
  mergeAnswerUpdate,
  priceInputs,
  withNewerResolution,
  withWholeResolution,
} from './answer-resolution'

describe('withWholeResolution', () => {
  // As an edit reads an answer back once it's unresolved: the revision, and
  // no resolution fields, since their columns are null.
  it('clears the resolution of an answer read open at a revision', () => {
    expect(withWholeResolution({ id: 'a1', text: 'Edited', resolutionRevision: 2 })).toEqual({
      id: 'a1',
      text: 'Edited',
      resolutionRevision: 2,
      resolution: null,
      resolutionTime: null,
      resolutionProbability: null,
      resolverId: null,
    })
  })

  it('keeps the resolution of an answer read resolved', () => {
    const resolved = {
      id: 'a1',
      resolution: 'MKT' as const,
      resolutionTime: 5,
      resolutionProbability: 0.3,
      resolverId: 'u1',
      resolutionRevision: 1,
    }
    expect(withWholeResolution(resolved)).toEqual(resolved)
  })

  it('leaves a patch without the revision as it is', () => {
    const patch = { id: 'a1', prob: 0.4 }
    expect(withWholeResolution(patch)).toBe(patch)
  })
})

// An answer a page holds, resolved YES at revision 1
const held = {
  id: 'a1',
  text: 'Rain',
  prob: 1,
  subsidyPool: 0,
  resolution: 'YES',
  resolutionTime: 5,
  resolutionProbability: 0.6,
  resolverId: 'u1',
  resolutionRevision: 1,
} as Answer

// The same answer unresolved at revision 2: its price, and the pending
// subsidy the resolution took, back.
const reopened = {
  id: 'a1',
  text: 'Rain',
  prob: 0.42,
  subsidyPool: 30,
  resolutionRevision: 2,
} as Answer

describe('mergeAnswerUpdate', () => {
  // An edit read the answer open, before it resolved, and arrives last.
  it('takes the other fields of an update from before a newer resolution', () => {
    const edit = withWholeResolution({
      id: 'a1',
      text: 'Rain, edited',
      prob: 0.42,
      subsidyPool: 30,
      resolutionRevision: 0,
    })
    expect(mergeAnswerUpdate(held, edit)).toEqual({ ...held, text: 'Rain, edited' })
  })

  // An edit read the answer resolved, before it was unresolved.
  it('keeps the price and pending subsidy a newer unresolve put back', () => {
    const { resolutionRevision: _, ...resolved } = held
    const edit = withWholeResolution({ ...resolved, text: 'Rain, edited', resolutionRevision: 1 })
    expect(mergeAnswerUpdate(reopened, edit)).toEqual({ ...reopened, text: 'Rain, edited' })
  })

  // An edit read the answer at 50%. A trade took it to 70%, and it was
  // resolved and reopened, before the edit's row arrived.
  it('keeps the price with the pools and p it is computed from', () => {
    const traded = { ...reopened, poolYes: 30, poolNo: 70, p: 0.5, prob: 0.7 }
    const row = withWholeResolution({
      ...traded,
      poolYes: 100,
      poolNo: 100,
      prob: 0.5,
      text: 'Rain, edited',
      resolutionRevision: 0,
    })
    const merged = mergeAnswerUpdate(traded, row)
    expect(merged).toEqual({ ...traded, text: 'Rain, edited' })
    // The answer's row and the Member's position value it alike.
    const market = { answers: [merged] } as MultiContract
    expect(getAnswerProbability(market, 'a1')).toBeCloseTo(merged.prob)
  })

  // A page holding 50% pools missed a trade to 70% and a resolution; the
  // reopen it hears says the price, and the pools and p it comes from.
  it('takes the pools a reopen sends with its price', () => {
    const stale = { ...held, poolYes: 100, poolNo: 100, p: 0.5, prob: 0.5 }
    const pools = { poolYes: 60, poolNo: 140, p: 0.5 }
    const reopen = withWholeResolution({
      id: 'a1',
      prob: 0.7,
      ...priceInputs({ ...stale, ...pools }),
      subsidyPool: 30,
      resolutionRevision: 2,
    })
    const merged = mergeAnswerUpdate(stale, reopen)
    expect(merged).toMatchObject({ ...pools, prob: 0.7, resolutionRevision: 2 })
    expect(merged.resolution).toBeUndefined()
    expect(getAnswerProbability({ answers: [merged] } as MultiContract, 'a1')).toBeCloseTo(0.7)
  })

  it('clears the resolution an update at a newer revision clears', () => {
    const unresolve = withWholeResolution({ id: 'a1', prob: 0.5, resolutionRevision: 2 })
    const merged = mergeAnswerUpdate(held, unresolve)
    expect(merged).toMatchObject({ text: 'Rain', prob: 0.5, resolutionRevision: 2 })
    expect(merged.resolution).toBeUndefined()
    expect(merged.resolverId).toBeUndefined()
  })

  it('applies a patch without a revision, and one to an answer without one', () => {
    expect(mergeAnswerUpdate(held, { prob: 0.9 })).toEqual({ ...held, prob: 0.9 })
    const { resolutionRevision: _, ...copy } = held
    expect(mergeAnswerUpdate(copy, { resolution: undefined, resolutionRevision: 0 })).toMatchObject(
      {
        resolutionRevision: 0,
        resolution: undefined,
      }
    )
  })
})

describe('withNewerResolution', () => {
  it('keeps the newer resolution of the answer held', () => {
    const read = { ...reopened, text: 'Rain, edited', resolutionRevision: 0 } as Answer
    expect(withNewerResolution(read, held)).toEqual({ ...held, text: 'Rain, edited' })
  })

  // A copy of the answer from before it was unresolved, as a market's stored
  // list can hold, at a numbered revision or from before revisions.
  it('keeps the newer unresolve, its price and pending subsidy', () => {
    expect(withNewerResolution(held, reopened)).toEqual(reopened)
    const { resolutionRevision: _, ...unrevised } = held
    expect(withNewerResolution(unrevised, reopened)).toEqual(reopened)
    expect(withNewerResolution(unrevised, { ...reopened, resolutionRevision: 0 })).toEqual({
      ...reopened,
      resolutionRevision: 0,
    })
  })

  it('takes the answer read when it is as new or newer', () => {
    const read = { id: 'a1', text: 'Rain', resolutionRevision: 2 } as Answer
    expect(withNewerResolution(read, held)).toBe(read)
    expect(withNewerResolution(held, undefined)).toBe(held)
    // Neither ordered: as before revisions.
    const { resolutionRevision: _, ...unrevised } = reopened
    expect(withNewerResolution(held, unrevised)).toBe(held)
  })
})
