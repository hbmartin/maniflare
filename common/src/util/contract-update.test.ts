import { it, expect } from 'vitest'

import type { Answer } from 'common/answer'
import { isOlderMarketRead, mergeContractUpdate } from './contract-update'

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

// A read's revision first, then the revision its answers were read at: a
// table read's is its own, a list's copy may be older or have none, and a
// copy loses a tie with its table read.
it('orders reads of a market by revision, then by the revision of their answers', () => {
  const table = (revision?: number) => ({ revision, answersRevision: revision })
  const copy = (revision: number, answersCopyRevision?: number) => ({
    revision,
    answersCopyRevision,
  })
  expect(isOlderMarketRead(table(4), copy(5))).toBe(true)
  expect(isOlderMarketRead(copy(5), table(4))).toBe(false)
  expect(isOlderMarketRead(copy(5), table(5))).toBe(true)
  expect(isOlderMarketRead(copy(5, 3), table(5))).toBe(true)
  expect(isOlderMarketRead(copy(5, 5), table(5))).toBe(true)
  expect(isOlderMarketRead(table(5), copy(5, 5))).toBe(false)
  expect(isOlderMarketRead(table(5), table(5))).toBe(false)
  expect(isOlderMarketRead(copy(5, 3), copy(5, 4))).toBe(true)
  expect(isOlderMarketRead(copy(5, 4), copy(5, 3))).toBe(false)
  expect(isOlderMarketRead(copy(5), copy(5, 3))).toBe(true)
  expect(isOlderMarketRead(copy(5, 3), copy(5))).toBe(false)
  expect(isOlderMarketRead(table(undefined), table(5))).toBe(false)
})
