import {
  Editor,
  Content,
  JSONContent,
  Extensions,
  getExtensionField,
  AnyExtension,
} from '@tiptap/react'
import { keyBy } from 'lodash'
import { createElement, Fragment, ReactNode } from 'react'

import { sanitizeRichText } from 'common/util/rich-text-sanitize'

export function insertContent(editor: Editor | null, ...contents: Content[]) {
  if (!editor) {
    return
  }

  let e = editor.chain()
  for (const content of contents) {
    e = e.createParagraphNear().insertContent(content)
  }
  // If you're getting an "undefined" error here, make sure the editor has a unique key
  e.run()
}

// stricter version of DOMOutputSpec from prosemirror-model  TODO: attrs is optional
type ProsemirrorDOM =
  | 0
  | string
  | [
      tag: string,
      attrs: Record<string, string | number | undefined>,
      ...content: ProsemirrorDOM[]
    ]

// Props React would treat as markup or script rather than as an attribute.
const UNSAFE_PROP = /^(on|dangerouslysetinnerhtml$|srcdoc$|style$)/i

/** An element's attributes as React props: plain values only. */
const toProps = (attrs: Record<string, unknown> | undefined) => {
  const props: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (UNSAFE_PROP.test(key)) continue
    if (typeof value !== 'string' && typeof value !== 'number') continue
    props[key === 'class' ? 'className' : key] = value
  }
  return props
}

const pmdToJSX = (dom: ProsemirrorDOM, children: ReactNode): ReactNode => {
  if (Array.isArray(dom)) {
    const [tag, attrs, ...content] = dom

    return createElement(
      tag,
      toProps(attrs),
      ...content.map((c) => pmdToJSX(c, children))
    )
  } else if (dom === 0) {
    if (Array.isArray(children)) {
      // wrap in fragment to stop missing key warnings
      return createElement(Fragment, {}, ...children)
    }
    return children
  } else {
    return dom
  }
}

export function getField(extension: AnyExtension, field: string) {
  const { name, options, storage } = extension
  return getExtensionField(extension, field, { name, options, storage })
}

/**
 * Generate jsx from the json content without an Editor.
 * If you want to render an actual text editor you should probably use Editor instead. This is for ssr.
 *
 * We can't use prosemirror node views (this is what tiptap `generateHTML` does) because it uses document which is on the client.
 *
 * The content is sanitized first (common/util/rich-text-sanitize.ts): its
 * attributes become React props, and content stored before the server
 * sanitized it could carry anything.
 */
export const generateReact = (doc: JSONContent, extensions: Extensions) => {
  const extensionsIncludingStarterKit = extensions.flatMap(
    (e) => getField(e, 'addExtensions')?.() ?? e
  )

  const exts = keyBy(extensionsIncludingStarterKit, 'name')

  const recurse = (content: JSONContent): ReactNode => {
    if (!content) return null
    if (!content.type) {
      return content.text
    }
    const extension = exts[content.type]
    if (!extension) {
      return ''
      // throw new Error(`No extension for type "${content.type}" exists.`)
    }

    let children: ReactNode = content.content?.map(recurse) ?? content.text

    // TODO: collapse adjacent marks of the same type
    if (content.marks) {
      const reversedMarks = [...content.marks].reverse()
      reversedMarks.forEach((m) => {
        const e = exts[m.type]
        if (!e) return
        const renderReact = getField(e, 'renderReact')
        if (renderReact) {
          children = renderReact(m.attrs ?? {}, children)
        } else {
          const renderHTML = getField(e, 'renderHTML')
          children = pmdToJSX(
            renderHTML({ HTMLAttributes: m.attrs ?? {} }),
            children
          )
        }
      })
    }

    const attrs = content.attrs ?? {}
    const renderReact = getField(extension, 'renderReact')
    if (renderReact) {
      return renderReact(attrs)
    }

    const renderHTML = getField(extension, 'renderHTML')

    return pmdToJSX(
      renderHTML?.({
        node: { attrs },
        HTMLAttributes: attrs,
      }) ?? 0,
      children
    )
  }

  const clean = sanitizeRichText(doc)
  return clean ? recurse(clean) : null
}
