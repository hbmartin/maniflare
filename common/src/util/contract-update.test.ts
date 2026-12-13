import { it, expect } from 'vitest'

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
  expect(
    mergeContractUpdate(latest, { question: 'Edited market' })
  ).toMatchObject({
    groupSlugs: ['cats', 'dogs'],
    question: 'Edited market',
  })
})
