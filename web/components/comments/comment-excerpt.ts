import type { JSONContent } from '@tiptap/core'

import type { ContractComment } from 'common/comment'
import { sanitizeRichText } from 'common/util/rich-text-sanitize'

// Modal headings need a short, readable quote, even for image-only replies.
// Leave spoilers hidden without constructing the editor's document schema.
export function commentExcerpt(comment: Pick<ContractComment, 'content' | 'text'>) {
  const doc = sanitizeRichText(comment.content)
  const text = (doc ? excerpt(doc).trim() : comment.text?.trim()) || 'Comment'
  const letters = Array.from(text)
  return letters.length > 160 ? letters.slice(0, 159).join('') + '…' : text
}

function excerpt(node: JSONContent): string {
  if (node.marks?.some((m) => m.type === 'spoiler')) return '[spoiler]'
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return ' '
  if (node.type === 'mention') return '@' + (node.attrs?.label || node.attrs?.id || 'member')
  if (node.type === 'contract-mention') return node.attrs?.label || '[market]'
  if (node.type === 'image') return node.attrs?.alt || '[image]'
  if (node.type === 'paragraph' || node.type === 'heading')
    return (node.content ?? []).map(excerpt).join('')
  return node.content
    ? node.content.map(excerpt).join(' ')
    : node.type === 'doc'
      ? ''
      : '[attachment]'
}
