import { describe, it, expect } from 'vitest'

import { emptySqlite, sqliteAvailable } from 'shared/test/d1'
import { likeContains, likeStartsWith } from './search'

const bytes = (s: string) => new TextEncoder().encode(s).length

describe('LIKE patterns', () => {
  it('escapes the wildcards in a term', () => {
    expect(likeContains(' 50%_off\\ ')).toBe('%50\\%\\_off\\\\%')
    expect(likeStartsWith('a_b')).toBe('a\\_b%')
  })

  it("fit D1's 50 bytes, cut at whole characters", () => {
    const long = 'Will the next president of the United States be a Democrat?'
    const pattern = likeContains(long)
    expect(bytes(pattern)).toBeLessThanOrEqual(50)
    expect(pattern).toBe(`%${long.slice(0, 48)}%`)

    // Four-byte characters aren't split, nor escapes.
    const emoji = likeStartsWith('🎉'.repeat(20))
    expect(bytes(emoji)).toBeLessThanOrEqual(50)
    expect(Array.from(emoji.slice(0, -1)).every((c) => c === '🎉')).toBe(true)
    const escapes = likeContains('_'.repeat(40))
    expect(bytes(escapes)).toBeLessThanOrEqual(50)
    expect(escapes).toBe(`%${'\\_'.repeat(24)}%`)
  })

  const itSqlite = sqliteAvailable ? it : it.skip
  itSqlite('still match the text the whole term would', () => {
    const db = emptySqlite()
    const question =
      'Will the next president of the United States be a Democrat?'
    const row = db
      .prepare(`select ? like ? escape '\\' as hit`)
      .get(question, likeContains(question.slice(5)))
    expect(row?.hit).toBe(1)
  })
})
