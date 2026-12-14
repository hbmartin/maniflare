import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { Content as FullContent } from './editor'
import { Content } from './read-content'

test('reading plain criteria preserves escaped text, blank paragraphs and the editor styling', () => {
  const content = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Rain < 10 mm & snow' }] },
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: 'At noon.' }] },
    ],
  }
  const props = { content, size: 'md' as const, className: 'mt-2' }
  const html = renderToStaticMarkup(<Content {...props} />)
  expect(html).toContain('<p>Rain &lt; 10 mm &amp; snow</p><p></p><p>At noon.</p>')
  expect(html).toBe(renderToStaticMarkup(<FullContent {...props} />))
})
