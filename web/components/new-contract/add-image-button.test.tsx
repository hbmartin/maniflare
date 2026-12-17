import assert from 'node:assert/strict'
import type { Editor } from '@tiptap/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'vitest'

import { AddImageButton } from './add-image-button'

const editor = (isLoading: boolean) =>
  ({ storage: { upload: { mutation: { isLoading, mutate: () => {} } } } }) as unknown as Editor

test('a labelled Add image button, not an icon alone', () => {
  const html = renderToStaticMarkup(<AddImageButton editor={editor(false)} />)
  assert.match(html, /<button type="button"[^>]*>.*Add image<\/button>/)
  assert.match(html, /<svg[^>]*aria-hidden="true"/)
  assert.match(html, /<input type="file" accept="[^"]*image\/\*"/)
})

test('says it’s adding while the image uploads', () => {
  const html = renderToStaticMarkup(<AddImageButton editor={editor(true)} />)
  assert.match(html, /<button type="button"[^>]*disabled=""[^>]*>.*Adding image…<\/button>/)
})
