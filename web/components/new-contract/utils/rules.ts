import type { JSONContent } from '@tiptap/core'

// Nodes that hold no rule by themselves.
const EMPTY_NODES = new Set(['doc', 'paragraph', 'hardBreak'])

/** Whether the rules say anything: some text, or an image, embed or the like. */
export function hasRules(doc: JSONContent | undefined): boolean {
  if (!doc) return false
  if (doc.type === 'text') return !!doc.text?.trim()
  if (doc.type && !EMPTY_NODES.has(doc.type)) return true
  return !!doc.content?.some((node) => hasRules(node))
}
