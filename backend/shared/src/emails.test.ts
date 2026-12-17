import { describe, expect, test } from 'vitest'

import { Contract } from 'common/contract'
import { resolutionSubject } from './emails'

const market = { question: 'Which bakery opens first?', outcomeType: 'BINARY' } as Contract
const answers = {
  question: 'Which bakery opens first?',
  outcomeType: 'MULTIPLE_CHOICE',
  shouldAnswersSumToOne: false,
  answers: [
    { id: 'a1', text: 'Crumb' },
    { id: 'a2', text: 'Rise' },
  ],
} as unknown as Contract

describe('resolutionSubject', () => {
  test('a resolved market says how', () => {
    expect(resolutionSubject(market, 'YES', 'YES', undefined)).toBe(
      'Resolved YES: Which bakery opens first?'
    )
  })

  test('a cancelled market says so', () => {
    expect(resolutionSubject(market, 'CANCEL', 'Cancelled', undefined)).toBe(
      'Cancelled: Which bakery opens first?'
    )
  })

  test('one cancelled answer of several is named, not the market', () => {
    expect(resolutionSubject(answers, 'CANCEL', 'Cancelled', 'a2')).toBe(
      'Cancelled “Rise”: Which bakery opens first?'
    )
  })
})
