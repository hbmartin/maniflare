import type { JSONContent } from '@tiptap/core'

import { isTemplateRules } from '../question-templates'

// Nodes that hold no rule by themselves.
const EMPTY_NODES = new Set(['doc', 'paragraph', 'hardBreak'])

/** Whether the rules say anything: some text, or an image, embed or the like. */
export function hasRules(doc: JSONContent | undefined): boolean {
  if (!doc) return false
  if (doc.type === 'text') return !!doc.text?.trim()
  if (doc.type && !EMPTY_NODES.has(doc.type)) return true
  return !!doc.content?.some((node) => hasRules(node))
}

/**
 * Whether a template may fill in the rules: they're empty, or still the one
 * paragraph a template wrote. Anything the Member wrote or added stays.
 */
export function canReplaceRules(doc: JSONContent | undefined) {
  if (!hasRules(doc)) return true
  const [paragraph, ...rest] = doc?.content ?? []
  if (rest.length || paragraph?.type !== 'paragraph') return false
  const parts = paragraph.content ?? []
  return parts.every((part) => part.type === 'text' && !part.marks?.length)
    ? isTemplateRules(parts.map((part) => part.text ?? '').join(''))
    : false
}
