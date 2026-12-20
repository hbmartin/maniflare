import { describe, expect, it } from 'vitest'

import { coverEmojiFor } from './cover-emoji'
import { COVER_EMOJI_CHOICES, isCoverEmoji } from './cover-emoji-choices'

describe('a market’s cover emoji', () => {
  it('is the creator’s pick when there is one', () => {
    expect(coverEmojiFor({ question: 'Will the baby be a girl?', coverEmoji: '🦄' })).toBe('🦄')
  })

  it('is guessed from the title otherwise, with dice when nothing fits', () => {
    expect(coverEmojiFor({ question: 'Will the baby arrive before Christmas?' })).toBe('👶')
    expect(coverEmojiFor({ question: 'Will it snow on Christmas Day?' })).toBe('🎄')
    expect(coverEmojiFor({ question: 'Who wins Monopoly on Sunday?' })).toBe('🎲')
    expect(coverEmojiFor({ question: 'Will Grandma finish her crossword?' })).toBe('🎲')
  })

  it('accepts each of the choices, and one or two emoji, but no words', () => {
    for (const emoji of COVER_EMOJI_CHOICES) expect(isCoverEmoji(emoji)).toBe(true)
    expect(isCoverEmoji('👨‍👩‍👧')).toBe(true)
    expect(isCoverEmoji('🏈🏆')).toBe(true)
    expect(isCoverEmoji('hi')).toBe(false)
    expect(isCoverEmoji('🏈 go')).toBe(false)
    expect(isCoverEmoji('')).toBe(false)
  })
})
