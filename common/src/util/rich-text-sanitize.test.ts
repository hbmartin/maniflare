import { describe, it, expect } from 'vitest'
import type { JSONContent } from '@tiptap/core'

import { sanitizeRichText } from './rich-text-sanitize'

// The instance is http://localhost:8787 here (common/instance-origin.ts).

const doc = (...content: unknown[]) => ({ type: 'doc', content })
const p = (...content: unknown[]) => ({ type: 'paragraph', content })
const text = (value: string, marks?: unknown[]) => ({
  type: 'text',
  text: value,
  ...(marks ? { marks } : {}),
})

// Every node and mark the editor makes, with the attributes it stores.
const everything = doc(
  { type: 'heading', attrs: { level: 2 }, content: [text('Title')] },
  p(
    text('bold', [{ type: 'bold' }]),
    text('italic', [{ type: 'italic' }]),
    text('strike', [{ type: 'strike' }]),
    text('code', [{ type: 'code' }]),
    text('secret', [{ type: 'spoiler' }]),
    text('link', [
      {
        type: 'link',
        attrs: { href: 'https://example.com', target: '_blank' },
      },
    ]),
    text('here', [{ type: 'link', attrs: { href: '/alice/market' } }]),
    { type: 'hardBreak' },
    { type: 'mention', attrs: { id: 'u1', label: 'alice' } },
    {
      type: 'contract-mention',
      attrs: { id: 'c1', label: '/alice/will-it-rain' },
    }
  ),
  {
    type: 'bulletList',
    content: [{ type: 'listItem', content: [p(text('one'))] }],
  },
  {
    type: 'orderedList',
    attrs: { start: 3 },
    content: [{ type: 'listItem', content: [p(text('three'))] }],
  },
  { type: 'blockquote', content: [p(text('quote'))] },
  { type: 'codeBlock', attrs: { language: null }, content: [text('x = 1')] },
  { type: 'horizontalRule' },
  { type: 'image', attrs: { src: '/media/a.png', alt: null, title: null } },
  {
    type: 'iframe',
    attrs: {
      src: 'https://www.youtube.com/embed/x',
      title: 'Embedded content',
      frameBorder: 0,
    },
  },
  { type: 'gridCardsComponent', attrs: { contractIds: 'c1,c2' } },
  {
    type: 'linkPreview',
    attrs: {
      id: 'l1',
      url: 'https://example.com/post',
      title: 'A post',
      description: 'About it',
      image: 'https://example.com/a.png',
    },
  },
  { type: 'tiptapTweet', attrs: { tweetId: 't123' } }
)

describe('sanitizing rich text', () => {
  it('keeps everything the editor makes as it is', () => {
    expect(sanitizeRichText(everything)).toEqual(everything)
  })

  it('drops attributes a node does not have', () => {
    const payload = doc({
      type: 'paragraph',
      attrs: {
        dangerouslySetInnerHTML: { __html: '<img src=x onerror=alert(1)>' },
        onclick: 'alert(1)',
        style: 'color:red',
        class: 'x',
      },
    })
    expect(sanitizeRichText(payload)).toEqual(doc({ type: 'paragraph' }))
  })

  it('keeps only plain values', () => {
    const result = sanitizeRichText(
      doc(
        { type: 'heading', attrs: { level: { toString: 'x' } } },
        {
          type: 'mention',
          attrs: { id: ['u1'], label: 'alice' },
        }
      )
    )
    expect(result).toEqual(
      doc({ type: 'heading' }, { type: 'mention', attrs: { label: 'alice' } })
    )
  })

  it('drops links and images to other schemes', () => {
    const result = sanitizeRichText(
      doc(
        p(
          text('click', [
            { type: 'link', attrs: { href: 'javascript:alert(1)' } },
            { type: 'bold' },
          ])
        ),
        { type: 'image', attrs: { src: 'data:image/svg+xml,<svg/>' } },
        { type: 'image', attrs: { src: 'https://a.test/a.png', onerror: 'x' } },
        {
          type: 'linkPreview',
          attrs: { url: 'https://a.test', image: 'javascript:alert(1)' },
        },
        { type: 'linkPreview', attrs: { url: '//evil.com' } }
      )
    )
    expect(result).toEqual(
      doc(
        p(text('click', [{ type: 'bold' }])),
        { type: 'image', attrs: { src: 'https://a.test/a.png' } },
        { type: 'linkPreview', attrs: { url: 'https://a.test' } }
      )
    )
  })

  it("embeds only another site's pages, without their own styles", () => {
    const result = sanitizeRichText(
      doc(
        {
          type: 'iframe',
          attrs: {
            src: 'https://a.test/embed',
            style: 'position:fixed;inset:0;opacity:0',
            class: 'x',
            allow: 'camera',
            width: 9999,
          },
        },
        { type: 'iframe', attrs: { src: '/admin' } },
        { type: 'iframe', attrs: { src: 'http://localhost:8787/admin' } },
        { type: 'iframe', attrs: { src: 'javascript:alert(1)' } }
      )
    )
    expect(result).toEqual(
      doc({ type: 'iframe', attrs: { src: 'https://a.test/embed' } })
    )
  })

  it('takes a market mention only to a path on this site', () => {
    const result = sanitizeRichText(
      doc(
        p({
          type: 'contract-mention',
          attrs: { id: 'c1', label: '/\t/evil.com' },
        })
      )
    )
    expect(result).toEqual(
      doc(p({ type: 'contract-mention', attrs: { id: 'c1' } }))
    )
  })

  it('drops unknown nodes and marks, and stray fields', () => {
    const result = sanitizeRichText(
      doc(
        { type: 'script', content: [text('alert(1)')] },
        p(text('hi', [{ type: 'font', attrs: { color: 'red' } }])),
        { type: 'paragraph', text: 'not text', extra: { a: 1 } },
        'a string',
        null
      )
    )
    expect(result).toEqual(doc(p(text('hi')), { type: 'paragraph' }))
  })

  it('needs a text node to have text', () => {
    expect(sanitizeRichText(doc(p({ type: 'text' }, text('ok'))))).toEqual(
      doc(p(text('ok')))
    )
  })

  it('stops at a deep nesting', () => {
    let deep: unknown = text('deep')
    for (let i = 0; i < 100; i++) deep = { type: 'blockquote', content: [deep] }
    const result = sanitizeRichText(doc(deep))
    let depth = 0
    let node: JSONContent | undefined = result ?? undefined
    while (node?.content?.length) {
      node = node.content[0]
      depth++
    }
    expect(depth).toBeLessThanOrEqual(50)
  })

  it('gives null for what is not a document', () => {
    expect(sanitizeRichText(null)).toBeNull()
    expect(sanitizeRichText('text')).toBeNull()
    expect(sanitizeRichText({ type: 'unknown' })).toBeNull()
  })
})
