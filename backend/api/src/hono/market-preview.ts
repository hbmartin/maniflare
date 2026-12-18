import type { Context } from 'hono'
import { escape } from 'lodash'

import { signInPathForPage } from 'common/auth/auth-pages'
import { contractPath } from 'common/contract'
import { getMarketBanner, UPLOAD_IMAGE_EXTENSIONS } from 'common/market-banner'
import type { MarketUrl } from 'common/util/market-url'
import type { Env } from 'shared/runtime/env'
import type { AppEnv } from './auth'

type MarketPreview = {
  id: string
  question: string
  coverImageUrl: string
}

const listedMarketWithBanner =
  "visibility = 'public' and deleted = 0 and data ->> 'coverImageUrl' <> ''"
// The Worker answers here before Next runs, so these responses get none of the
// page headers in web/next.config.js. The preview can be a newcomer's first
// page from the club: it carries the same HSTS.
const previewHeaders = {
  'Cache-Control': 'private, no-store',
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
}

const isUploadedImage = (contentType: string | undefined): contentType is string =>
  !!contentType && Object.prototype.hasOwnProperty.call(UPLOAD_IMAGE_EXTENSIONS, contentType)

/** The signed-out page and social card at the ordinary Market URL. */
export async function marketLinkPreview(request: Request, env: Env, marketUrl: MarketUrl) {
  const { origin, slug, username: creatorUsername } = marketUrl
  const market = await env.DB.prepare(
    `select id, question, data ->> 'coverImageUrl' as coverImageUrl
     from contracts where slug = ? and data ->> 'creatorUsername' = ?
     and ${listedMarketWithBanner}`
  )
    .bind(slug, creatorUsername)
    .first<MarketPreview>()
  if (!market) return
  const banner = getMarketBanner(market.id, market.coverImageUrl, origin)
  if (!banner) return
  if (banner.upload) {
    const object = await env.MEDIA.head(banner.upload.key)
    if (!isUploadedImage(object?.httpMetadata?.contentType)) return
  }

  const title = escape(market.question)
  const description = 'Free to play with play money. Sign in to view this Market.'
  const canonical = escape(new URL(contractPath({ creatorUsername, slug }), origin).href)
  const image = escape(banner.url)
  const signIn = escape(signInPathForPage(new URL(request.url)))
  // A banner on another site goes only in the social card, which preview
  // services fetch. A visitor's browser loads banners from this site alone, so
  // that site doesn't learn who opened the link.
  const shownBanner = banner.upload ? `\n    <img src="${image}" alt="">` : ''
  const html = `<!doctype html>
<html lang="en" prefix="og: https://ogp.me/ns#">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${image}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="${image}">
  <style>
    html { color-scheme: light dark; }
    body { margin: 0; font: 1rem/1.5 system-ui, sans-serif; }
    main { max-width: 42rem; margin: clamp(2rem, 8vh, 5rem) auto; padding: 0 1.25rem; }
    h1 { font-size: clamp(1.6rem, 5vw, 2.5rem); line-height: 1.15; overflow-wrap: anywhere; }
    img { display: block; max-width: 100%; max-height: min(48vh, 24rem); border-radius: 0.75rem; }
    a { display: inline-block; margin-top: 1.5rem; padding: 0.75rem 1.25rem; border-radius: 0.5rem; background: LinkText; color: Canvas; font-weight: 600; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>${shownBanner}
    <a href="${signIn}">Sign in to view this market</a>
  </main>
</body>
</html>`
  return new Response(request.method === 'HEAD' ? null : html, {
    headers: {
      ...previewHeaders,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy':
        "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'Referrer-Policy': 'no-referrer',
      Vary: 'Cookie',
    },
  })
}

/** Only the current uploaded banner of a listed Market can be fetched here. */
export async function serveMarketBanner(c: Context<AppEnv>) {
  const missing = () => new Response(null, { status: 404, headers: previewHeaders })
  const { marketId, filename } = c.req.param()
  const coverImageUrl = await c.env.DB.prepare(
    `select data ->> 'coverImageUrl' as coverImageUrl
     from contracts where id = ? and ${listedMarketWithBanner}`
  )
    .bind(marketId)
    .first<string>('coverImageUrl')
  const upload = getMarketBanner(marketId, coverImageUrl, new URL(c.req.url).origin)?.upload
  if (!upload || upload.filename !== filename) return missing()
  const object = await c.env.MEDIA.get(upload.key)
  if (!object) return missing()
  const contentType = object.httpMetadata?.contentType
  if (!isUploadedImage(contentType)) {
    await object.body.cancel()
    return missing()
  }
  return new Response(object.body as ReadableStream, {
    headers: {
      ...previewHeaders,
      'Content-Type': contentType,
      'Content-Length': String(object.size),
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  })
}
