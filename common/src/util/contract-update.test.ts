import { it, expect } from 'vitest'

import type { Answer } from 'common/answer'
import { mergeContractUpdate, reconcileContractRead } from './contract-update'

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
// resolution or unresolve, which the page has already shown, or from before
// answers had revisions.
it('keeps the newer resolution of an answer an update lists', () => {
  const resolved = {
    id: 'a1',
    text: 'Rain',
    prob: 1,
    resolution: 'YES',
    resolutionRevision: 1,
  } as Answer
  const open = { id: 'a2', text: 'Wind', prob: 0.3, resolutionRevision: 0 } as Answer
  const reopened = { id: 'a3', text: 'Snow', prob: 0.42, resolutionRevision: 2 } as Answer
  const current = { id: 'market', answers: [resolved, open, reopened] }
  const update = {
    answers: [
      { id: 'a1', text: 'Rain, edited', prob: 0.5, resolutionRevision: 0 },
      { id: 'a2', text: 'Wind', prob: 0, resolution: 'NO', resolutionRevision: 1 },
      { id: 'a3', text: 'Snow', prob: 1, resolution: 'YES' },
    ] as Answer[],
  }
  expect(mergeContractUpdate(current, update).answers).toEqual([
    { id: 'a1', text: 'Rain, edited', prob: 1, resolution: 'YES', resolutionRevision: 1 },
    { id: 'a2', text: 'Wind', prob: 0, resolution: 'NO', resolutionRevision: 1 },
    reopened,
  ])
})

// A page lost its connection while an answer reopened and another was added,
// and reads the market again once it follows it. Meanwhile it heard of a
// Topic change, a resolution and an answer the read came too early for.
it('takes a market read again, but for what the page heard while it was out', () => {
  const held = {
    id: 'market',
    groupSlugs: ['cats', 'dogs'],
    groupSlugsRevision: 2,
    volume: 50,
    answers: [
      { id: 'a1', index: 0, text: 'Rain', prob: 1, resolution: 'YES', resolutionRevision: 1 },
      { id: 'a2', index: 1, text: 'Wind', prob: 0, resolution: 'NO', resolutionRevision: 3 },
      { id: 'a4', index: 3, text: 'Hail', prob: 0.5, resolutionRevision: 0 },
    ] as Answer[],
  }
  const read = {
    id: 'market',
    groupSlugs: ['cats'],
    groupSlugsRevision: 1,
    volume: 90,
    answers: [
      { id: 'a1', index: 0, text: 'Rain', prob: 0.42, resolutionRevision: 2 },
      { id: 'a2', index: 1, text: 'Wind', prob: 0.3, resolutionRevision: 2 },
      { id: 'a3', index: 2, text: 'Snow', prob: 0.5, resolutionRevision: 0 },
    ] as Answer[],
  }
  expect(reconcileContractRead(held, read)).toEqual({
    id: 'market',
    groupSlugs: ['cats', 'dogs'],
    groupSlugsRevision: 2,
    volume: 90,
    answers: [read.answers[0], held.answers[1], read.answers[2], held.answers[2]],
  })
})
