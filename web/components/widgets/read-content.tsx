import type { JSONContent } from '@tiptap/core'
import clsx from 'clsx'
import dynamic from 'next/dynamic'
import { useMemo } from 'react'

import { sanitizeRichText } from 'common/util/rich-text-sanitize'
import { Linkify } from './linkify'
import { LoadingContent } from './loading-content'
import { displayProseClass, proseClass } from './prose'

const FormattedContent = dynamic(() => import('./editor').then((m) => m.Content), {
  loading: LoadingContent,
})

// Plain paragraphs only need React text nodes. Keep the full renderer for
// marks, mentions, embeds, lists and other formatting, including on the server.
export function Content(props: {
  content: JSONContent | string
  size: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const { content, size, className } = props
  const paragraphs = useMemo(() => plainParagraphs(content), [content])
  if (typeof content === 'string')
    return (
      <Linkify
        className={clsx('whitespace-pre-line', proseClass(size), className)}
        text={content}
      />
    )
  if (!paragraphs) return <FormattedContent {...props} />

  return (
    <div className={displayProseClass(size, className)}>
      {paragraphs.map((text, index) => (
        <p key={index}>{text}</p>
      ))}
    </div>
  )
}

function plainParagraphs(content: JSONContent | string) {
  if (typeof content === 'string') return
  const doc = sanitizeRichText(content)
  if (doc?.type !== 'doc' || doc.marks) return
  const paragraphs: string[] = []
  for (const node of doc.content ?? []) {
    if (node.type !== 'paragraph' || node.marks) return
    let line = ''
    for (const child of node.content ?? []) {
      if (child.type !== 'text' || child.marks) return
      line += child.text
    }
    paragraphs.push(line)
  }
  return paragraphs
}
