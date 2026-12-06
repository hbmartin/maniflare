// HTML for emails: values interpolated into `html` are escaped, so text from
// users (questions, comments, names) can't add markup. Markup built by
// another `html` passes through as is.

export class SafeHtml {
  constructor(readonly value: string) {}
  toString() {
    return this.value
  }
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ENTITIES[c])

type Value = string | number | SafeHtml | null | undefined | false | Value[]

const toHtml = (value: Value): string =>
  Array.isArray(value)
    ? value.map(toHtml).join('')
    : value instanceof SafeHtml
    ? value.value
    : value === null || value === undefined || value === false
    ? ''
    : escapeHtml(String(value))

export function html(strings: TemplateStringsArray, ...values: Value[]) {
  return new SafeHtml(
    strings.reduce(
      (out, s, i) => out + s + (i < values.length ? toHtml(values[i]) : ''),
      ''
    )
  )
}

const DECODE: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
}

/**
 * The plain-text part: the HTML's words, with each link's address after it.
 * Tags may have whitespace before their `>`, as prettier formats the
 * templates.
 */
export function htmlToText(source: string) {
  return (
    source
      .replace(/<(head|style|script)[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      // Whitespace in HTML source is a space, as a browser shows it.
      .replace(/\s+/g, ' ')
      .replace(
        /<a\s[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a\s*>/gi,
        (_, href: string, label: string) => {
          const text = label.replace(/<[^>]+>/g, '').trim()
          const url = href.replace(/&amp;/g, '&')
          return text && text !== url ? `${text}: ${url}` : url
        }
      )
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h[1-6]|tr|table|li)\s*>/gi, '\n\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (e) => DECODE[e])
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  )
}
