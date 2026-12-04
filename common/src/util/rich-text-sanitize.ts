import type { JSONContent } from '@tiptap/core'

import { isInstanceUrl } from 'common/instance-origin'
import { isAnchor, isLocalPath, isSafeUrl } from './safe-url'

// Rich text (TipTap JSON) from Users, cut down to what the editor makes: its
// node and mark types, each with only its own attributes, as plain values.
// The web renderer passes attributes on to React elements, so anything else
// (`dangerouslySetInnerHTML`, `onerror`, a `style` string) could run script
// or crash the page. The server applies this to every rich text it stores
// (richTextSchema in common/api/zod-types.ts), and the web renderer to all it
// shows (generateReact), which covers what was stored before.

/** Gives the value to keep, or undefined to drop the attribute. */
type Attr = (value: unknown) => unknown

type Spec = {
  attrs?: Record<string, Attr>
  /** Without a valid one of these, the whole node or mark goes. */
  required?: string[]
}

const MAX_DEPTH = 50

const text =
  (max = 2000): Attr =>
  (v) =>
    typeof v === 'string' ? v.slice(0, max) : undefined

const intIn =
  (min: number, max: number): Attr =>
  (v) =>
    typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
      ? v
      : undefined

/** A link: http(s), a path on this site, or an anchor on the page. */
const href: Attr = (v) =>
  isSafeUrl(v, { allowRelative: true }) || isAnchor(v) ? v : undefined

const image: Attr = (v) =>
  isSafeUrl(v, { allowRelative: true }) ? v : undefined

/**
 * An embed: another site's page only. The sandbox lets an embed run scripts
 * as its own origin, which for a page of this site would be this site's.
 */
const embed: Attr = (v) => (isSafeUrl(v) && !isInstanceUrl(v) ? v : undefined)

const frameBorder: Attr = (v) =>
  typeof v === 'number' || (typeof v === 'string' && /^\d{1,3}$/.test(v))
    ? v
    : undefined

const NODES: Record<string, Spec> = {
  doc: {},
  paragraph: {},
  text: {},
  blockquote: {},
  bulletList: {},
  listItem: {},
  hardBreak: {},
  horizontalRule: {},
  heading: { attrs: { level: intIn(1, 6) } },
  orderedList: { attrs: { start: intIn(0, 1_000_000) } },
  codeBlock: { attrs: { language: text(50) } },
  image: {
    attrs: { src: image, alt: text(), title: text() },
    required: ['src'],
  },
  mention: { attrs: { id: text(100), label: text(100) } },
  'contract-mention': {
    attrs: {
      id: text(100),
      label: (v) => (isLocalPath(v) ? v.slice(0, 500) : undefined),
    },
  },
  iframe: {
    attrs: { src: embed, title: text(300), frameBorder },
    required: ['src'],
  },
  gridCardsComponent: { attrs: { contractIds: text(10_000) } },
  linkPreview: {
    attrs: {
      id: text(100),
      url: href,
      title: text(500),
      description: text(),
      image,
    },
    required: ['url'],
  },
  tiptapTweet: { attrs: { tweetId: text(50) } },
}

const MARKS: Record<string, Spec> = {
  bold: {},
  italic: {},
  strike: {},
  code: {},
  spoiler: {},
  link: {
    attrs: { href, target: (v) => (v === '_blank' ? v : undefined) },
    required: ['href'],
  },
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The allowed attributes, as given or null; undefined when a required one is
 * missing or invalid.
 */
function cleanAttrs(spec: Spec, attrs: unknown) {
  const given = isObject(attrs) ? attrs : {}
  const kept: Record<string, unknown> = {}
  for (const [key, check] of Object.entries(spec.attrs ?? {})) {
    if (!(key in given)) continue
    const value = given[key] === null ? null : check(given[key])
    if (value !== undefined) kept[key] = value
  }
  if (spec.required?.some((key) => kept[key] == null)) return undefined
  return kept
}

function cleanMarks(marks: unknown) {
  if (!Array.isArray(marks)) return []
  const kept: NonNullable<JSONContent['marks']> = []
  for (const mark of marks) {
    if (!isObject(mark) || typeof mark.type !== 'string') continue
    const spec = MARKS[mark.type]
    if (!spec) continue
    const attrs = cleanAttrs(spec, mark.attrs)
    if (!attrs) continue
    kept.push(
      Object.keys(attrs).length
        ? { type: mark.type, attrs }
        : { type: mark.type }
    )
  }
  return kept
}

function clean(node: unknown, depth: number): JSONContent | null {
  if (depth > MAX_DEPTH || !isObject(node) || typeof node.type !== 'string')
    return null
  const spec = NODES[node.type]
  if (!spec) return null
  const attrs = cleanAttrs(spec, node.attrs)
  if (!attrs) return null

  const out: JSONContent = { type: node.type }
  if (Object.keys(attrs).length) out.attrs = attrs
  if (node.type === 'text') {
    if (typeof node.text !== 'string') return null
    out.text = node.text
  } else if (Array.isArray(node.content)) {
    out.content = node.content
      .map((child) => clean(child, depth + 1))
      .filter((child): child is JSONContent => child !== null)
  }
  const marks = cleanMarks(node.marks)
  if (marks.length) out.marks = marks
  return out
}

/**
 * The document with only the editor's node and mark types and their own
 * attributes, or null when nothing of it is valid.
 */
export function sanitizeRichText(doc: unknown): JSONContent | null {
  return clean(doc, 0)
}
