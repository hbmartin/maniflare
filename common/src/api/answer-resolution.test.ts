import { describe, expect, it } from 'vitest'

import type { Answer } from 'common/answer'
import { mergeAnswerUpdate, withNewerResolution, withWholeResolution } from './answer-resolution'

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
  resolution: 'YES',
  resolutionTime: 5,
  resolutionProbability: 0.6,
  resolverId: 'u1',
  resolutionRevision: 1,
} as Answer

describe('mergeAnswerUpdate', () => {
  // An edit read the answer open, before it resolved, and arrives last.
  it('takes the other fields of an update from before a newer resolution', () => {
    const edit = withWholeResolution({ id: 'a1', text: 'Rain, edited', resolutionRevision: 0 })
    expect(mergeAnswerUpdate(held, edit)).toEqual({ ...held, text: 'Rain, edited' })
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
    const read = { ...held, text: 'Rain, edited', resolutionRevision: 0 } as Answer
    delete read.resolution
    expect(withNewerResolution(read, held)).toEqual({ ...held, text: 'Rain, edited' })
  })

  it('takes the answer read when it is as new or newer', () => {
    const read = { id: 'a1', text: 'Rain', resolutionRevision: 2 } as Answer
    expect(withNewerResolution(read, held)).toBe(read)
    expect(withNewerResolution(held, undefined)).toBe(held)
  })
})
