import { describe, it, expect } from 'vitest'

import { from, limit, renderSql, select } from './sql-builder'

describe('renderSql limits', () => {
  it('keeps a limit of 0, which asks for no rows', () => {
    expect(renderSql(select('*'), from('bets'), limit(0))).toBe(
      'select *\nfrom bets\nlimit 0'
    )
  })

  it('pages with an offset, and drops the offset without a limit', () => {
    expect(renderSql(select('*'), from('bets'), limit(10, 20))).toBe(
      'select *\nfrom bets\nlimit 10\noffset 20'
    )
    expect(renderSql(select('*'), from('bets'))).toBe('select *\nfrom bets')
  })

  it('takes the last limit given', () => {
    expect(renderSql(select('*'), from('bets'), limit(10), limit(0))).toBe(
      'select *\nfrom bets\nlimit 0'
    )
  })
})
