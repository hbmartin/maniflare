import { instanceOrigin } from 'common/instance-origin'

const MARKET_SLUG_REGEX = /^[a-z0-9-]+$/i

export type MarketUrl = {
  username: string
  slug: string
  origin: string
}

/** The Market a link to this instance points at, if it points at one. */
export const matchMarketUrl = (text: string): MarketUrl | null => {
  try {
    const url = new URL(text.trim())
    if (url.origin !== instanceOrigin()) return null
    const parts = url.pathname.split('/').filter(Boolean)
    if (parts.length !== 2) return null
    const [username, slug] = parts
    if (!MARKET_SLUG_REGEX.test(slug)) return null
    return { username, slug, origin: url.origin }
  } catch {
    return null
  }
}
