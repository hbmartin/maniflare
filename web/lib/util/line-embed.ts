import { isReservedUsername } from 'common/envs/constants'
import { isInstanceUrl } from 'common/instance-origin'
import { matchMarketUrl, type MarketUrl } from 'common/util/market-url'

// Text is plain (ADR 0008). A line that is nothing but a link shows what the
// link points at: an image, a video, a YouTube video, a Market in this Club
// or a preview card. Every other link stays a link in its line.

export type LineEmbed =
  | { kind: 'image'; url: string }
  | { kind: 'video'; url: string }
  | { kind: 'youtube'; url: string; id: string }
  | { kind: 'market'; url: string; market: MarketUrl }
  | { kind: 'link'; url: string }

const LINK_LINE = /^https?:\/\/\S+$/i
const UPLOAD_PATH = /^\/media\/[\w.-]+$/
const IMAGE_PATH = /\.(apng|avif|gif|jpe?g|png|svg|webp)$/i
const VIDEO_PATH = /\.(mp4|webm)$/i
const HAS_EXTENSION = /\.[a-z0-9]{1,5}$/i
const YOUTUBE_ID = /^[\w-]{11}$/
const YOUTUBE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com']

/** What a line of text embeds: only a lone http(s) link does. */
export function lineEmbed(line: string): LineEmbed | undefined {
  const text = line.trim()
  // Uploads in text written before ADR 0008 kept their path alone.
  if (UPLOAD_PATH.test(text))
    return IMAGE_PATH.test(text) || !HAS_EXTENSION.test(text)
      ? { kind: 'image', url: text }
      : undefined
  if (!LINK_LINE.test(text)) return undefined
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return undefined
  }

  // Pages here are https; an http image would be blocked as mixed content.
  const own = isInstanceUrl(text)
  const loadable = url.protocol === 'https:' || own
  const { pathname } = url
  // Uploads are served from /media/<key>, which may carry no extension.
  const upload = own && pathname.startsWith('/media/') && !HAS_EXTENSION.test(pathname)
  if (loadable && (IMAGE_PATH.test(pathname) || upload)) return { kind: 'image', url: text }
  if (loadable && VIDEO_PATH.test(pathname)) return { kind: 'video', url: text }

  // /<username>/<slug>, where the first part isn't one of the app's routes.
  const market = matchMarketUrl(text)
  if (market && !isReservedUsername(market.username))
    return { kind: 'market', url: text, market }

  const id = youtubeId(url)
  if (id) return { kind: 'youtube', url: text, id }

  return { kind: 'link', url: text }
}

function youtubeId(url: URL) {
  const host = url.hostname.toLowerCase()
  const parts = url.pathname.split('/').filter(Boolean)
  let id: string | null | undefined
  if (host === 'youtu.be') id = parts[0]
  else if (YOUTUBE_HOSTS.includes(host)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v')
    else if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) id = parts[1]
  }
  return id && YOUTUBE_ID.test(id) ? id : undefined
}

/** A text's lines, each with the embed it stands for, if any. */
export const textLines = (text: string) =>
  text.split(/\r?\n/).map((line) => ({ line, embed: lineEmbed(line) }))
