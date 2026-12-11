import type { Headers as WorkerHeaders } from '@cloudflare/workers-types'
import type { Context } from 'hono'

import { ENV_CONFIG } from 'common/envs/constants'
import {
  BRANDING_ASSET_PATHS,
  getBrandingAsset,
  type BrandingAsset,
} from 'common/instance-branding'
import type { AppEnv } from './auth'

export async function serveBrandingAsset(
  c: Context<AppEnv>,
  asset: BrandingAsset
) {
  // The Worker excludes these exact public paths from remembering an origin.
  if (new URL(c.req.url).pathname !== BRANDING_ASSET_PATHS[asset]) {
    return c.notFound()
  }
  const file = getBrandingAsset(c.env, asset)
  const ifNoneMatch = c.req.header('if-none-match')
  // Pass only the cache validator. R2 also understands write preconditions.
  const onlyIf = ifNoneMatch
    ? (new Headers({
        'if-none-match': ifNoneMatch,
      }) as unknown as WorkerHeaders)
    : undefined
  const object = file && (await c.env.MEDIA.get(file.key, { onlyIf }))
  if (!file || !object) {
    const headers = { 'Cache-Control': 'no-store' }
    if (asset === 'favicon') {
      return new Response(null, {
        status: 302,
        headers: { ...headers, Location: ENV_CONFIG.faviconPath },
      })
    }
    return new Response(null, { status: 404, headers })
  }

  const headers = {
    'Cache-Control': 'public, max-age=0, must-revalidate',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    ETag: object.httpEtag,
  }
  if (!('body' in object)) return new Response(null, { status: 304, headers })
  return new Response(object.body as ReadableStream, {
    headers: { ...headers, 'Content-Type': file.contentType },
  })
}
