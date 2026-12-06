import { type JSONContent } from '@tiptap/core'
import { marked } from 'marked'

import { APIError } from 'common/api/utils'
import { sanitizeRichText } from 'common/util/rich-text-sanitize'
import { escapeHtml } from 'shared/email/html'
import { htmlToRichText } from 'shared/utils'

export function anythingToRichText(props: {
  html?: string
  markdown?: string
  jsonString?: string
  raw?: string
}): JSONContent | undefined {
  const { raw, html, markdown, jsonString } = props

  if (html) {
    return htmlToRichText(html)
  } else if (markdown) {
    return htmlToRichText(marked.parse(markdown))
  } else if (jsonString) {
    let json: unknown
    try {
      json = JSON.parse(jsonString)
    } catch {
      throw new APIError(400, 'The rich text JSON is not valid JSON')
    }
    return sanitizeRichText(json) ?? undefined
  } else if (raw) {
    return htmlToRichText(`<p>${escapeHtml(raw)}</p>`)
  } else {
    return undefined
  }
}
