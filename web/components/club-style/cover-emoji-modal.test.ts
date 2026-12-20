import { expect, test } from 'vitest'

import { pickedCover } from './cover-emoji-modal'

// A read fills in the guess when there's no pick, so the guess reads as none.
test('a cover counts as picked only when it isn’t the guess', () => {
  const question = 'Will it snow on Christmas?'
  expect(pickedCover({ question, coverEmoji: '🎄' })).toBeUndefined()
  expect(pickedCover({ question, coverEmoji: undefined })).toBeUndefined()
  expect(pickedCover({ question, coverEmoji: '🎂' })).toBe('🎂')
})
