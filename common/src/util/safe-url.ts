import { isInstanceUrl } from 'common/instance-origin'

// Checks for URLs that come from Users: links and images in rich text, and a
// sign-in page's `next`. Browsers drop tabs and newlines from a URL before
// parsing it, so `/\t/evil.com` would be `//evil.com`, another site: a URL
// with a control character is never safe.

// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001f\u007f]/
const PLACEHOLDER = 'https://placeholder.invalid'

/** A path on this site, such as `/alice/market`, never `//host` or `/\host`. */
export function isLocalPath(path: unknown): path is string {
  if (typeof path !== 'string' || !path.startsWith('/')) return false
  if (path.startsWith('//') || CONTROL.test(path) || path.includes('\\'))
    return false
  try {
    return new URL(path, PLACEHOLDER).origin === PLACEHOLDER
  } catch {
    return false
  }
}

/** An anchor on the page, such as `#section`. */
export function isAnchor(href: unknown): href is string {
  return typeof href === 'string' && /^#\S*$/.test(href) && !CONTROL.test(href)
}

/**
 * An absolute http(s) URL, or with `allowRelative` also a path on this site.
 * Never `javascript:`, `data:` or the like.
 */
export function isSafeUrl(
  url: unknown,
  opts: { allowRelative?: boolean } = {}
): url is string {
  if (typeof url !== 'string' || !url || CONTROL.test(url)) return false
  if (opts.allowRelative && isLocalPath(url)) return true
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

/** Whether the absolute URL `url` is on `origin`. */
export function isSameOrigin(url: string, origin: string) {
  try {
    return new URL(url).origin === new URL(origin).origin
  } catch {
    return false
  }
}

/** Frames can only load another origin's absolute HTTP(S) URL. */
export const isSafeEmbedUrl = (url: unknown): url is string =>
  isSafeUrl(url) && !isInstanceUrl(url)
