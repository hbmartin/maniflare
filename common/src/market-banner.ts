import { instanceOrigin } from './instance-origin'

export const UPLOAD_KEY = /^user-images\/[\w-]+\/([\w-]+\.([a-z]+))$/
export const MARKET_BANNER_PATH = '/media/market-banners/'

export const UPLOAD_IMAGE_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
}

const imageExtensions = new Set(Object.values(UPLOAD_IMAGE_EXTENSIONS))

const parse = (url: string, origin: string) => {
  try {
    return new URL(url, origin)
  } catch {
    return undefined
  }
}

// The upload `source` names, if it's an image a Member uploaded to the
// instance at `origin` (/media/user-images/…), as uploads are stored.
function upload(source: URL, origin: string) {
  if (source.username || source.password || source.origin !== origin) return
  if (!source.pathname.startsWith('/media/')) return
  const key = source.pathname.slice('/media/'.length)
  const parts = UPLOAD_KEY.exec(key)
  if (!parts || !imageExtensions.has(parts[2])) return
  return { key, filename: parts[1] }
}

/**
 * The path of `url` if it's an image a Member uploaded here, written as a
 * path or as a link to this instance: the only cover photos a market's card
 * loads.
 */
export function uploadedImagePath(url: string | undefined, origin = instanceOrigin()) {
  const source = url ? parse(url, origin) : undefined
  return source && upload(source, origin) ? source.pathname : undefined
}

export function getMarketBanner(
  marketId: string,
  coverImageUrl: string | null | undefined,
  origin: string
) {
  if (!coverImageUrl) return
  const source = parse(coverImageUrl, origin)
  if (!source || source.username || source.password) return
  if (source.origin !== origin) {
    if (source.protocol === 'https:' && /^https:\/\//i.test(coverImageUrl)) {
      return { url: source.href }
    }
    return
  }
  const found = upload(source, origin)
  if (!found) return
  return {
    url: origin + MARKET_BANNER_PATH + encodeURIComponent(marketId) + '/' + found.filename,
    upload: found,
  }
}
