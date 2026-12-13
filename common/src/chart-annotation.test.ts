import { describe, it, expect } from 'vitest'

import { formatChartAnnotationDate } from './chart-annotation'

const cardOptions = { month: 'short', day: 'numeric' } as const
const modalOptions = { ...cardOptions, year: 'numeric' } as const

describe('formatChartAnnotationDate', () => {
  it.each([cardOptions, modalOptions])(
    'keeps a legacy invalid annotation renderable with %j',
    (options) => {
      expect(formatChartAnnotationDate(Number.MAX_SAFE_INTEGER, options)).toBe(
        'Invalid Date'
      )
    }
  )

  it.each([cardOptions, modalOptions])(
    'preserves valid dates with %j',
    (options) => {
      const date = new Date('2025-10-12T00:30:00Z')
      expect(formatChartAnnotationDate(date.getTime(), options)).toBe(
        date.toLocaleDateString('en-US', options)
      )
    }
  )
})
