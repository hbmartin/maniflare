import type { Context } from 'hono'
import { escape } from 'lodash'

import { signInPathForPage } from 'common/auth/auth-pages'
import { contractPath } from 'common/contract'
import { getMarketBanner, UPLOAD_IMAGE_EXTENSIONS } from 'common/market-banner'
import { matchMarketUrl } from 'common/util/market-url'
import type { Env } from 'shared/runtime/env'
import type { AppEnv } from './auth'

type MarketPreview = {
  id: string
  question: string
  coverImageUrl: string
}

const listedMarketWithBanner =
  "visibility = 'public' and deleted = 0 and data ->> 'coverImageUrl' <> ''"
const previewHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
}

const isUploadedImage = (contentType: string | undefined): contentType is string =>
  !!contentType && Object.prototype.hasOwnProperty.call(UPLOAD_IMAGE_EXTENSIONS, contentType)

/** A social card at the ordinary Market URL, before rendering the member page. */
export async function marketLinkPreview(request: Request, env: Env) {
  const match = matchMarketUrl(request.url)
  if (!match) return
  const { origin, slug, username: creatorUsername } = match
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
  const html = `<!doctype html>
<html lang="en" prefix="og: https://ogp.me/ns#">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${canonical}">
  <meta property="og:image" content="${image}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:image" content="${image}">
</head>
<body><a href="${signIn}">Sign in to view this Market</a></body>
</html>`
  return new Response(request.method === 'HEAD' ? null : html, {
    headers: {
      ...previewHeaders,
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      Vary: 'Cookie, Sec-Fetch-Mode, User-Agent',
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
