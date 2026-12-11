import {
  createExecutionContext,
  env,
  waitOnExecutionContext,
} from 'cloudflare:test'
import { expect, it } from 'vitest'

import {
  BRANDING_ASSET_PATHS,
  type BrandingAssetVars,
} from 'common/instance-branding'
import type { Env } from 'shared/runtime/env'
import { createFetchHandler } from '../fetch'
import { ORIGIN } from './helpers'

const handle = createFetchHandler()
const imageBytes = (value: string) => new TextEncoder().encode(value)
const readImage = async (response: Response) =>
  new Uint8Array(await response.arrayBuffer())

async function request(
  path: string,
  vars: BrandingAssetVars,
  init?: RequestInit
) {
  const ctx = createExecutionContext()
  const response = await handle(
    new Request(ORIGIN + path, init),
    { ...(env as unknown as Env), ...vars },
    ctx
  )
  await waitOnExecutionContext(ctx)
  return response
}

it('serves the configured logo and favicon without signing in', async () => {
  const logoBytes = imageBytes('test logo')
  const faviconBytes = imageBytes('test favicon')
  await env.MEDIA.put('branding/community.webp', logoBytes, {
    httpMetadata: { contentType: 'text/html' },
  })
  await env.MEDIA.put('branding/community.ICO', faviconBytes)
  const vars = {
    INSTANCE_LOGO_FILE: 'community.webp',
    INSTANCE_FAVICON_FILE: 'community.ICO',
  }
  const instanceOrigin = 'https://markets.example.test'
  await env.KV.put('instance-origin', instanceOrigin)
  const unverified = {
    headers: { cookie: 'maniflare.session_token=unverified' },
  }
  const logo = await request(BRANDING_ASSET_PATHS.logo, vars, unverified)
  expect(logo.status).toBe(200)
  expect(logo.headers.get('content-type')).toBe('image/webp')
  expect(logo.headers.get('x-content-type-options')).toBe('nosniff')
  expect(logo.headers.get('cache-control')).toContain('must-revalidate')
  expect(await readImage(logo)).toEqual(logoBytes)
  const alias = await request('/media/branding/%6cogo', vars, unverified)
  expect(alias.ok).toBe(false)
  expect(await env.KV.get('instance-origin')).toBe(instanceOrigin)

  const favicon = await request(BRANDING_ASSET_PATHS.favicon, vars)
  expect(favicon.status).toBe(200)
  expect(favicon.headers.get('content-type')).toBe('image/x-icon')
  expect(await readImage(favicon)).toEqual(faviconBytes)

  const head = await request(BRANDING_ASSET_PATHS.favicon, vars, {
    method: 'HEAD',
  })
  expect(head.status).toBe(200)
  expect(head.headers.get('etag')).toBe(favicon.headers.get('etag'))
  expect(await head.text()).toBe('')
})

it('revalidates the logo after its R2 object is replaced', async () => {
  const key = 'branding/replaced.png'
  const vars = { INSTANCE_LOGO_FILE: 'replaced.png' }
  const originalBytes = imageBytes('old logo')
  const newBytes = imageBytes('new logo')
  await env.MEDIA.put(key, originalBytes)
  const original = await request(BRANDING_ASSET_PATHS.logo, vars)
  expect(await readImage(original)).toEqual(originalBytes)
  const init = { headers: { 'if-none-match': original.headers.get('etag')! } }
  const unchanged = await request(BRANDING_ASSET_PATHS.logo, vars, init)
  expect(unchanged.status).toBe(304)
  expect(await unchanged.text()).toBe('')

  await env.MEDIA.put(key, newBytes)
  const updated = await request(BRANDING_ASSET_PATHS.logo, vars, init)
  expect(updated.status).toBe(200)
  expect(updated.headers.get('etag')).not.toBe(original.headers.get('etag'))
  expect(await readImage(updated)).toEqual(newBytes)
})

it('falls back for missing and invalid assets and keeps member uploads private', async () => {
  const memberKey = 'user-images/member/photo.png'
  await env.MEDIA.put(memberKey, 'private content')
  for (const filename of ['missing.png', '../' + memberKey, 'logo.svg']) {
    const response = await request(BRANDING_ASSET_PATHS.logo, {
      INSTANCE_LOGO_FILE: filename,
    })
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('no-store')
  }
  const favicon = await request(BRANDING_ASSET_PATHS.favicon, {
    INSTANCE_FAVICON_FILE: 'missing.png',
  })
  expect(favicon.status).toBe(302)
  expect(favicon.headers.get('location')).toBe('/favicon.ico')
  expect((await request('/media/' + memberKey, {})).status).toBe(401)
  expect((await request('/media/branding/other.png', {})).status).toBe(401)
})
