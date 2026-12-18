import { describe, expect, test } from 'vitest'

import { Contract } from 'common/contract'
import { resolutionSubject, toDisplayResolution } from './emails'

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

describe('toDisplayResolution', () => {
  // The email, its subject and the in-app notice all read this.
  test('an answer resolved partly reads as the market shows it', () => {
    const resolved = {
      ...answers,
      answers: [
        { id: 'a1', text: 'Crumb', prob: 0.125, resolution: 'MKT', resolutionProbability: 0.125 },
        { id: 'a2', text: 'Rise', prob: 0.0004, resolution: 'MKT', resolutionProbability: 0.0004 },
      ],
    } as unknown as Contract
    const crumb = toDisplayResolution(resolved, 'MKT', undefined, undefined, 'a1')
    expect(crumb).toBe('Crumb 12.5%')
    expect(resolutionSubject(resolved, 'MKT', crumb, 'a1')).toBe(
      'Resolved Crumb 12.5%: Which bakery opens first?'
    )
    expect(toDisplayResolution(resolved, 'MKT', undefined, undefined, 'a2')).toBe('Rise 0.04%')
  })

  test('an answer resolved YES or NO says so', () => {
    expect(toDisplayResolution(answers, 'NO', undefined, undefined, 'a1')).toBe('Crumb NO')
  })
})
