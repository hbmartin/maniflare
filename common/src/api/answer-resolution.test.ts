import { describe, expect, it } from 'vitest'

import { withWholeResolution } from './answer-resolution'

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
