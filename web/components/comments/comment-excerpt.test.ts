import { expect, test } from 'vitest'

import { commentExcerpt } from './comment-excerpt'

test('comment excerpts preserve mentions and hide spoilers in dialog titles', () => {
  const content = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'mention', attrs: { label: 'Maya' } },
          { type: 'text', text: ' picked ' },
          { type: 'text', text: 'Otters', marks: [{ type: 'spoiler' }] },
        ],
      },
    ],
  }
  expect(commentExcerpt({ content })).toBe('@Maya picked [spoiler]')
  expect(
    commentExcerpt({
      content: { type: 'doc', content: [{ type: 'image', attrs: { src: '/media/pic' } }] },
    })
  ).toBe('[image]')
  expect(commentExcerpt({ content: {}, text: 'Old reply' })).toBe('Old reply')
})
