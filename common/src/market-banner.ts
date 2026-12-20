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

/**
 * Whether `url` is an image a Member uploaded here (/media/user-images/…),
 * as uploads are stored: the only cover photos a market's card loads.
 */
export function isUploadedImagePath(url: string | undefined) {
  if (!url?.startsWith('/media/')) return false
  const parts = UPLOAD_KEY.exec(url.slice('/media/'.length))
  return !!parts && imageExtensions.has(parts[2])
}

export function getMarketBanner(
  marketId: string,
  coverImageUrl: string | null | undefined,
  origin: string
) {
  if (!coverImageUrl) return
  let source: URL
  try {
    source = new URL(coverImageUrl, origin)
  } catch {
    return
  }
  if (source.username || source.password) return
  if (source.origin !== origin) {
    if (source.protocol === 'https:' && /^https:\/\//i.test(coverImageUrl)) {
      return { url: source.href }
    }
    return
  }

  if (!source.pathname.startsWith('/media/')) return
  const key = source.pathname.slice('/media/'.length)
  const parts = UPLOAD_KEY.exec(key)
  if (!parts || !imageExtensions.has(parts[2])) return
  const filename = parts[1]
  return {
    url: origin + MARKET_BANNER_PATH + encodeURIComponent(marketId) + '/' + filename,
    upload: { key, filename },
  }
}
