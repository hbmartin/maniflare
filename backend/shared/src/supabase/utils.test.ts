import { expect, it } from 'vitest'

import { bulkUpdateDataQuery, updateDataQuery } from './utils'

// denormalize-answers writes a market's copy of its answers with the revision
// it read them at; another writer would leave that revision wrong (ADR 0009).
it("refuses to write a market's copy of its answers, and nothing else", () => {
  const refusal = "A market's copy of its answers is denormalize-answers' alone"
  expect(() => updateDataQuery('contracts', 'id', { id: 'market', answers: [] })).toThrow(refusal)
  expect(() => bulkUpdateDataQuery('contracts', [{ id: 'market', answers: [] }])).toThrow(refusal)
  expect(updateDataQuery('contracts', 'id', { id: 'market', volume: 10 })).toContain(
    'update "contracts"'
  )
  expect(updateDataQuery('contracts', 'id', { id: 'market', answers: undefined })).toContain(
    'update "contracts"'
  )
})
