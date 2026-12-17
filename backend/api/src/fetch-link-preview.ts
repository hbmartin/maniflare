import type { HTMLRewriter as WorkerHTMLRewriter } from '@cloudflare/workers-types'

import type { APIResponse } from 'common/api/schema'
import { isInstanceUrl } from 'common/instance-origin'
import type { LinkPreview } from 'common/link-preview'
import { removeUndefinedProps } from 'common/util/object'
import { isSafeUrl } from 'common/util/safe-url'
import { log } from 'shared/utils'
import { APIError, type APIHandler } from './helpers/endpoint'

// The editor's link cards: a page's Open Graph title, description, image
// and site name (or its <title> and meta description). Read with the
// Workers HTMLRewriter, which streams the page and stops at <body>. A link
// to an image with no extension to say so is marked as one, so it shows
// inline like any other https image (ADR 0008).

const TIMEOUT_MS = 5000
// Read at most this much of a page: its <head> is well within it.
const MAX_BYTES = 512 * 1024
const MAX_REDIRECTS = 3
// The longest each field is kept.
const MAX_TITLE = 300
const MAX_DESCRIPTION = 1000
const MAX_SITE_NAME = 100

export const fetchLinkPreview: APIHandler<'fetch-link-preview'> = async (props) => {
  const preview = await getLinkPreview(props.url)
  if (!preview) throw new APIError(500, 'Error fetching link preview.')
  return preview
}

async function getLinkPreview(url: string): Promise<APIResponse<'fetch-link-preview'> | undefined> {
  const stop = new AbortController()
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(TIMEOUT_MS)])
  try {
    const res = await fetchPage(url.trim(), signal)
    if (!res) return undefined
    const type = res.headers.get('content-type')?.toLowerCase() ?? ''
    if (res.ok && type.startsWith('image/')) {
      // The headers say all there is to know: the browser loads the image.
      await res.body?.cancel()
      return { url, title: '', image: url, isImage: true }
    }
    if (!res.ok || !type.includes('text/html')) {
      await res.body?.cancel()
      return undefined
    }

    const meta: Record<string, string> = {}
    let title = ''
    const Rewriter = (globalThis as unknown as { HTMLRewriter: typeof WorkerHTMLRewriter })
      .HTMLRewriter
    const page = new Rewriter()
      .on('meta', {
        element(e) {
          const key = (e.getAttribute('property') ?? e.getAttribute('name'))?.toLowerCase()
          const content = e.getAttribute('content')
          if (key && content && !(key in meta)) meta[key] = content
        },
      })
      .on('title', {
        text(t) {
          if (title.length < MAX_TITLE * 4) title += t.text
        },
      })
      .on('body', {
        // Everything a preview needs is in <head>.
        element() {
          stop.abort()
        },
      })
      .transform(res as never) as unknown as Response
    await drain(page, stop)

    const pick = (max: number, ...keys: string[]) => {
      const value = keys.map((k) => meta[k]).find((v) => v?.trim())
      return value ? clip(decodeEntities(value.trim()), max) : undefined
    }
    const pageTitle =
      pick(MAX_TITLE, 'og:title', 'twitter:title') ?? clip(cleanText(title), MAX_TITLE)
    if (!pageTitle) return undefined
    const image = pick(2000, 'og:image', 'og:image:url', 'twitter:image')
    const imageUrl = image ? absolute(image, res.url || url) : undefined
    return removeUndefinedProps({
      url,
      title: pageTitle,
      description: pick(MAX_DESCRIPTION, 'og:description', 'twitter:description', 'description'),
      siteName: pick(MAX_SITE_NAME, 'og:site_name'),
      image: isSafeUrl(imageUrl) ? imageUrl : undefined,
    }) as LinkPreview
  } catch (error) {
    log('link preview failed', { url, error: String(error) })
    return undefined
  }
}

/**
 * The page at `url`, following at most a few redirects, each to another
 * site's http(s) page; undefined for any other URL.
 */
async function fetchPage(url: string, signal: AbortSignal) {
  let target = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isSafeUrl(target) || isInstanceUrl(target)) return undefined
    const res = await fetch(target, {
      headers: {
        accept: 'text/html, image/*;q=0.8',
        'user-agent': 'Mozilla/5.0 (compatible; link preview)',
      },
      redirect: 'manual',
      signal,
    })
    const location = res.headers.get('location')
    if (res.status < 300 || res.status >= 400 || !location) return res
    await res.body?.cancel()
    const next = absolute(location, target)
    if (!next) return undefined
    target = next
  }
  return undefined
}

/**
 * Reads a body to its end, until <body> aborts the fetch, or until it has
 * read MAX_BYTES.
 */
async function drain(page: Response, stop: AbortController) {
  const reader = page.body?.getReader()
  if (!reader) return
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      bytes += value?.byteLength ?? 0
      if (bytes > MAX_BYTES) {
        stop.abort()
        await reader.cancel()
        return
      }
    }
  } catch (e) {
    if (!(e instanceof Error && e.name === 'AbortError')) throw e
  }
}

const clip = (text: string | undefined, max: number) =>
  text && text.length > max ? text.slice(0, max - 1) + '…' : text

const cleanText = (text: string) => decodeEntities(text.replace(/\s+/g, ' ').trim()) || undefined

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
