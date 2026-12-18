import { it, expect } from 'vitest'

import type { Answer } from 'common/answer'
import { mergeContractUpdate } from './contract-update'

it('keeps the committed Topic list when broadcasts arrive out of order', () => {
  const initial = { id: 'market', groupSlugs: [], groupSlugsRevision: 0 }
  const latest = mergeContractUpdate(initial, {
    groupSlugs: ['cats', 'dogs'],
    groupSlugsRevision: 2,
  })
  expect(
    mergeContractUpdate(latest, {
      groupSlugs: ['cats'],
      groupSlugsRevision: 1,
    })
  ).toBe(latest)
  expect(mergeContractUpdate(latest, { question: 'Edited market' })).toMatchObject({
    groupSlugs: ['cats', 'dogs'],
    question: 'Edited market',
  })
})

// A market's update can list its answers as read before an answer's newer
// resolution or unresolve, which the page has already shown.
it('keeps the newer resolution of an answer an update lists', () => {
  const resolved = { id: 'a1', text: 'Rain', resolution: 'YES', resolutionRevision: 1 } as Answer
  const open = { id: 'a2', text: 'Wind', resolutionRevision: 0 } as Answer
  const current = { id: 'market', answers: [resolved, open] }
  const update = {
    answers: [
      { id: 'a1', text: 'Rain, edited', resolutionRevision: 0 },
      { id: 'a2', text: 'Wind', resolution: 'NO', resolutionRevision: 1 },
    ] as Answer[],
  }
  expect(mergeContractUpdate(current, update).answers).toEqual([
    { id: 'a1', text: 'Rain, edited', resolution: 'YES', resolutionRevision: 1 },
    { id: 'a2', text: 'Wind', resolution: 'NO', resolutionRevision: 1 },
  ])
})
