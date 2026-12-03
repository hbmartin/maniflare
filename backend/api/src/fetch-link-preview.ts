import type { HTMLRewriter as WorkerHTMLRewriter } from '@cloudflare/workers-types'

import type { LinkPreview } from 'common/link-preview'
import { removeUndefinedProps } from 'common/util/object'
import { log } from 'shared/utils'
import { APIError, type APIHandler } from './helpers/endpoint'

// The editor's link cards: a page's Open Graph title, description, image
// and site name (or its <title> and meta description). Read with the
// Workers HTMLRewriter, which streams the page and stops at <body>.

const TIMEOUT_MS = 5000

export const fetchLinkPreview: APIHandler<'fetch-link-preview'> = async (
  props
) => {
  const preview = await getLinkPreview(props.url)
  if (!preview) throw new APIError(500, 'Error fetching link preview.')
  return preview
}

export async function getLinkPreview(
  url: string
): Promise<LinkPreview | undefined> {
  let target: URL
  try {
    target = new URL(url.trim())
  } catch {
    return undefined
  }
  if (target.protocol !== 'https:' && target.protocol !== 'http:')
    return undefined

  const stop = new AbortController()
  try {
    const res = await fetch(target, {
      headers: {
        accept: 'text/html',
        'user-agent': 'Mozilla/5.0 (compatible; link preview)',
      },
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(TIMEOUT_MS)]),
    })
    if (!res.ok || !res.headers.get('content-type')?.includes('text/html'))
      return undefined

    const meta: Record<string, string> = {}
    let title = ''
    const Rewriter = (
      globalThis as unknown as { HTMLRewriter: typeof WorkerHTMLRewriter }
    ).HTMLRewriter
    const page = new Rewriter()
      .on('meta', {
        element(e) {
          const key = (
            e.getAttribute('property') ?? e.getAttribute('name')
          )?.toLowerCase()
          const content = e.getAttribute('content')
          if (key && content && !(key in meta)) meta[key] = content
        },
      })
      .on('title', {
        text(t) {
          title += t.text
        },
      })
      .on('body', {
        // Everything a preview needs is in <head>.
        element() {
          stop.abort()
        },
      })
      .transform(res as never) as unknown as Response
    await drain(page)

    const pick = (...keys: string[]) => {
      const value = keys.map((k) => meta[k]).find((v) => v?.trim())
      return value ? decodeEntities(value.trim()) : undefined
    }
    const pageTitle = pick('og:title', 'twitter:title') ?? cleanText(title)
    if (!pageTitle) return undefined
    const image = pick('og:image', 'og:image:url', 'twitter:image')
    return removeUndefinedProps({
      url,
      title: pageTitle,
      description: pick('og:description', 'twitter:description', 'description'),
      siteName: pick('og:site_name'),
      image: image ? absolute(image, res.url || target.href) : undefined,
    }) as LinkPreview
  } catch (error) {
    log('link preview failed', { url, error: String(error) })
    return undefined
  }
}

/** Reads a body to its end, or until <body> aborts the fetch. */
async function drain(page: Response) {
  const reader = page.body?.getReader()
  if (!reader) return
  try {
    while (!(await reader.read()).done);
  } catch (e) {
    if (!(e instanceof Error && e.name === 'AbortError')) throw e
  }
}

const cleanText = (text: string) =>
  decodeEntities(text.replace(/\s+/g, ' ').trim()) || undefined

const absolute = (href: string, base: string) => {
  try {
    return new URL(href, base).href
  } catch {
    return undefined
  }
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/** HTMLRewriter hands over attribute values and text as written. */
function decodeEntities(text: string) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === '#') {
      const n =
        code[1] === 'x' || code[1] === 'X'
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match
    }
    return NAMED[code.toLowerCase()] ?? match
  })
}
