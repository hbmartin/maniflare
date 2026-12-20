import { expect, it } from 'vitest'

import type { CPMMMultiContract } from 'common/contract'
import { convertContract, withTableAnswers } from './convert'
import type { Row } from './types'

const stored = (data: Record<string, unknown>, revision = 6) =>
  ({
    data: {
      id: 'market',
      mechanism: 'cpmm-multi-1',
      outcomeType: 'MULTIPLE_CHOICE',
      answers: [{ id: 'copied', index: 0, prob: 0.5 }],
      ...data,
    },
    revision,
  }) as unknown as Row<'contracts'>

const answerRow = (id: string, index: number) =>
  ({ id, index, contract_id: 'market', prob: 0.7 }) as Row<'answers'>

// denormalize-answers stores the revision it read the copy at; a page takes
// the answers' broadcasts only from after it (Contract.answersCopyRevision).
it("gives a market's stored copy of its answers the revision it was read at", () => {
  const market = convertContract(stored({ answersCopyRevision: 4 }))
  expect(market).toMatchObject({ revision: 6, answersCopyRevision: 4 })
  expect(market).not.toHaveProperty('answersRevision')
  expect(convertContract(stored({}))).not.toHaveProperty('answersCopyRevision')
  expect(convertContract(stored({ answersRevision: 9 }))).not.toHaveProperty('answersRevision')
})

it('gives answers read from their table the revision of the market read with them', () => {
  const [market] = withTableAnswers(
    [convertContract(stored({ answersCopyRevision: 4 }))],
    [answerRow('second', 1), answerRow('first', 0)]
  ) as CPMMMultiContract[]
  expect(market.answersRevision).toBe(6)
  expect(market).not.toHaveProperty('answersCopyRevision')
  expect(market.answers.map((a) => a.id)).toEqual(['first', 'second'])
})

// Pages show the cover without the guesses in their scripts: a read brings it.
it("gives a market its creator's cover, or one guessed from its question", () => {
  expect(convertContract(stored({ question: 'Snow on Christmas?' })).coverEmoji).toBe('🎄')
  expect(
    convertContract(stored({ question: 'Snow on Christmas?', coverEmoji: '⚡' })).coverEmoji
  ).toBe('⚡')
  expect(convertContract(stored({ question: 'Who wins?' })).coverEmoji).toBe('🏆')
})
