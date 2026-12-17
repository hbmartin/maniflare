import { expect, test } from 'vitest'

import { commentExcerpt } from './comment-excerpt'

test('comment excerpts put the lines on one, and name images', () => {
  expect(commentExcerpt({ content: '@Maya picked\n\nOtters' })).toBe('@Maya picked Otters')
  expect(commentExcerpt({ content: 'https://cdn.example.com/pic.png' })).toBe('[image]')
  expect(commentExcerpt({ content: 'See https://example.com/a' })).toBe('See https://example.com/a')
  expect(commentExcerpt({ content: '  ' })).toBe('Comment')
  expect(commentExcerpt({ content: 'é'.repeat(200) })).toBe('é'.repeat(159) + '…')
})
