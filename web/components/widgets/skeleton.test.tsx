import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'vitest'

import { Skeleton, SkeletonRows } from './skeleton'

test('a placeholder shimmers in the shape it is given, unseen by assistive tech', () => {
  const html = renderToStaticMarkup(<Skeleton className="h-4 w-20" />)
  assert.match(html, /aria-hidden="true"/)
  assert.match(html, /class="motion-shimmer bg-ink-100 block h-4 w-20"/)
})

test('a loading list is rows of a face and two lines, and says it is loading', () => {
  const html = renderToStaticMarkup(<SkeletonRows rows={4} />)
  assert.match(html, /^<div role="status"/)
  assert.match(html, /Loading…/)
  assert.equal(html.match(/rounded-full/g)?.length, 4)
  assert.equal(html.match(/motion-shimmer/g)?.length, 12)
})
