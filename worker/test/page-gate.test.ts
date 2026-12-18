import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import { inProcessApi } from 'common/api/in-process'
import { pathWithPrefix } from 'common/api/utils'
import type { Env } from 'shared/runtime/env'
import { createFetchHandler, signInRedirect } from '../fetch'
import { creatorOf, seedMarket } from './fixtures'
import { captureLogs, operatorMember, ORIGIN } from './helpers'

// The Worker sends a page request without a session cookie to sign-in.

const page = (path: string, cookie?: string) =>
  new Request(`https://maniflare.test${path}`, {
    headers: cookie ? { cookie } : {},
  })

describe('the page gate', () => {
  it('sends a visitor without a session to sign-in, to come back', () => {
    const response = signInRedirect(page('/alice/will-it-rain?tab=bets'))
    expect(response?.status).toBe(302)
    expect(response?.headers.get('location')).toBe(
      'https://maniflare.test/sign-in?next=%2Falice%2Fwill-it-rain%3Ftab%3Dbets'
    )
    expect(signInRedirect(page('/'))?.headers.get('location')).toBe(
      'https://maniflare.test/sign-in'
    )
  })

  it('preserves a saved onboarding destination when there is no cookie', () => {
    const next = '/alice/will-it-rain?tab=bets'
    const path = `/onboarding?next=${encodeURIComponent(next)}`
    expect(signInRedirect(page(path))?.headers.get('location')).toBe(
      `https://maniflare.test/sign-in?next=${encodeURIComponent(next)}`
    )
    expect(signInRedirect(page(path, 'maniflare.session_token=abc.def'))).toBe(undefined)
  })

  it('rejects ambiguous and invalid onboarding destinations', () => {
    for (const path of [
      '/onboarding?next=%2Fhome&next=%2Foperator',
      '/onboarding?next=%2Fsign-in',
      '/onboarding?next=https%3A%2F%2Fother.test',
    ]) {
      expect(signInRedirect(page(path))?.headers.get('location')).toBe(
        'https://maniflare.test/sign-in'
      )
    }
  })

  it('lets through the sign-in page, and a request with a session cookie', () => {
    expect(signInRedirect(page('/sign-in'))).toBeUndefined()
    for (const name of ['maniflare.session_token', '__Secure-maniflare.session_token'])
      expect(signInRedirect(page('/home', `theme=dark; ${name}=abc.def`))).toBeUndefined()
  })

  it("doesn't take a cookie whose name only ends like the session's", () => {
    expect(signInRedirect(page('/home', 'xmaniflare.session_token=abc'))).toBeDefined()
  })
})

describe('public Market link previews', () => {
  const handler = createFetchHandler(async () => ({
    app: { fetch: () => new Response('Member page') },
    routes: { staticRoutes: [], dynamicRoutes: [] },
  }))
  const fetchPage = async (path: string, init?: RequestInit) => {
    const ctx = createExecutionContext()
    const response = await handler(new Request(ORIGIN + path, init), env as unknown as Env, ctx)
    await waitOnExecutionContext(ctx)
    return response
  }
  const upload = async (filename: string, contentType = 'image/png') => {
    const key = 'user-images/operator/' + filename
    await env.MEDIA.put(key, new Uint8Array([9, 8, 7]), { httpMetadata: { contentType } })
    return '/media/' + key
  }

  beforeAll(captureLogs)

  it('serves the current uploaded banner without exposing the rules or the original upload', async () => {
    const member = await operatorMember()
    const creator = creatorOf(member, 'Operator')
    const coverImageUrl = await upload('pond.png')
    await seedMarket(creator, 'pond', {
      question: 'A pond with "fish" & frogs?',
      description: 'Private resolution rules.',
      data: { coverImageUrl },
    })
    const path = '/' + creator.username + '/pond'
    const marketLink = path + '?tab=bets'
    const imagePath = '/media/market-banners/pond/pond.png'
    const preview = await fetchPage(marketLink, {
      headers: { range: 'bytes=0-32768', 'user-agent': 'Slackbot-LinkExpanding/1.0' },
    })
    expect(preview.status).toBe(200)
    expect(preview.headers.get('cache-control')).toContain('no-store')
    expect(preview.headers.get('x-robots-tag')).toContain('noindex')
    expect(preview.headers.get('vary')).toBe('Cookie')
    expect(preview.headers.get('strict-transport-security')).toBe('max-age=31536000')
    expect(preview.headers.get('content-security-policy')).toContain("img-src 'self';")
    const html = await preview.text()
    expect(html).toContain('content="A pond with &quot;fish&quot; &amp; frogs?"')
    expect(html).toContain('property="og:url" content="' + ORIGIN + path + '"')
    expect(html).toContain('property="og:image" content="' + ORIGIN + imagePath + '"')
    expect(html).toContain('name="twitter:image" content="' + ORIGIN + imagePath + '"')
    expect(html).toContain('<img src="' + ORIGIN + imagePath + '" alt="">')
    expect(html).not.toContain('Private resolution rules.')
    expect(html).not.toContain(coverImageUrl)
    expect(html).toContain('href="/sign-in?next=' + encodeURIComponent(marketLink) + '"')

    const browserLikePreview = await fetchPage(marketLink, {
      headers: {
        'sec-fetch-dest': 'document',
        'sec-fetch-mode': 'navigate',
        'sec-fetch-site': 'none',
        'user-agent': 'ExamplePreviewFetcher/1.0',
      },
    })
    expect(browserLikePreview.status).toBe(200)
    expect(await browserLikePreview.text()).toBe(html)

    const head = await fetchPage(path, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')
    const image = await fetchPage(imagePath)
    expect(image.status).toBe(200)
    expect(image.headers.get('content-type')).toBe('image/png')
    expect(image.headers.get('strict-transport-security')).toBe('max-age=31536000')
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([9, 8, 7]))
    expect((await fetchPage(coverImageUrl)).status).toBe(401)
    expect((await fetchPage('/someone-else/pond')).status).toBe(302)
    expect((await fetchPage(path, { method: 'POST' })).status).toBe(302)
    expect(await (await fetchPage(path, { headers: { cookie: member.cookie } })).text()).toBe(
      'Member page'
    )
  })

  it('checks the current cover, listing status and file type on each request', async () => {
    const creator = creatorOf(await operatorMember(), 'Operator')
    const coverImageUrl = await upload('original.png')
    const replacement = await upload('replacement.png')
    const mislabeledImage = await upload('rules.png', 'application/pdf')
    await seedMarket(creator, 'banner-edits', { data: { coverImageUrl } })
    const path = '/' + creator.username + '/banner-edits'
    const imagePath = '/media/market-banners/banner-edits/'
    const edit = (field: string, value: string | number | null) =>
      env.DB.prepare("update contracts set data = json_set(data, ?, ?) where id = 'banner-edits'")
        .bind('$.' + field, value)
        .run()

    await edit('coverImageUrl', replacement)
    expect((await fetchPage(imagePath + 'original.png')).status).toBe(404)
    expect((await fetchPage(imagePath + 'replacement.png')).status).toBe(200)
    await edit('visibility', 'unlisted')
    expect((await fetchPage(path)).status).toBe(302)
    expect((await fetchPage(imagePath + 'replacement.png')).status).toBe(404)
    await edit('visibility', 'public')
    await edit('deleted', 1)
    expect((await fetchPage(path)).status).toBe(302)
    expect((await fetchPage(imagePath + 'replacement.png')).status).toBe(404)
    await edit('deleted', 0)
    await edit('coverImageUrl', null)
    expect((await fetchPage(path)).status).toBe(302)
    expect((await fetchPage(imagePath + 'replacement.png')).status).toBe(404)
    await edit('coverImageUrl', mislabeledImage)
    expect((await fetchPage(path)).status).toBe(302)
    expect((await fetchPage(imagePath + 'rules.png')).status).toBe(404)
    await edit('coverImageUrl', '/media/user-images/operator/missing.png')
    expect((await fetchPage(path)).status).toBe(302)
    expect((await fetchPage(imagePath + 'missing.png')).status).toBe(404)
    await edit('coverImageUrl', 'https://images.example.test/banner.jpg')
    const external = await fetchPage(path)
    expect(external.status).toBe(200)
    // Preview services still get the banner in the card. A visitor's browser
    // isn't sent to the other site: the page shows no image and allows none.
    expect(external.headers.get('content-security-policy')).not.toContain('https:')
    const externalHtml = await external.text()
    expect(externalHtml).toContain(
      'property="og:image" content="https://images.example.test/banner.jpg"'
    )
    expect(externalHtml).toContain(
      'name="twitter:image" content="https://images.example.test/banner.jpg"'
    )
    expect(externalHtml).not.toContain('<img')
    expect(externalHtml).toContain('Sign in to view this market')
  })
})

// A page rendered on the server calls the API in-process, addressed as under
// `next dev` (web/lib/api/server-api.ts). Over HTTPS the browser's session
// cookie is __Secure-maniflare.session_token, which better-auth reads only
// when the API sees the page's https origin.
describe('a page calling the API in-process', () => {
  beforeAll(captureLogs)

  it('is the signed-in User over HTTPS', async () => {
    const { cookie } = await operatorMember()
    expect(cookie).toContain('__Secure-maniflare.session_token=')
    const handler = createFetchHandler(async () => ({
      app: {
        fetch: async (page: Request) => {
          const response = await inProcessApi()!(
            new Request(`http://localhost:8787/api/${pathWithPrefix('me')}`, {
              headers: { cookie: page.headers.get('cookie') ?? '' },
            })
          )
          return new Response(String(response.status))
        },
      },
      routes: { staticRoutes: [], dynamicRoutes: [] },
    }))
    const ctx = createExecutionContext()
    const response = await handler(
      new Request(`${ORIGIN}/me`, { headers: { cookie } }),
      env as unknown as Env,
      ctx
    )
    await waitOnExecutionContext(ctx)
    expect(await response.text()).toBe('200')
  })
})

// Under OpenNext, Next's own 404 is bare text: no html, title or lang. The
// Worker serves the app's 404 page in its place, still with status 404.
describe('a page that is not found', () => {
  const cookie = 'maniflare.session_token=abc.def'
  const handler = createFetchHandler(async () => ({
    app: {
      fetch: async (page: Request) =>
        new URL(page.url).pathname === '/404'
          ? new Response('<html lang="en"><title>Page not found</title></html>', {
              status: 404,
              headers: { 'content-type': 'text/html; charset=utf-8' },
            })
          : new Response('This page could not be found', {
              status: 404,
              headers: { 'referrer-policy': 'strict-origin', 'content-length': '28' },
            }),
    },
    routes: { staticRoutes: [], dynamicRoutes: [] },
  }))
  const get = async (path: string, accept: string) => {
    const ctx = createExecutionContext()
    const response = await handler(
      new Request(`${ORIGIN}${path}`, { headers: { cookie, accept } }),
      env as unknown as Env,
      ctx
    )
    await waitOnExecutionContext(ctx)
    return response
  }

  it("gets the app's 404 page, with status 404", async () => {
    const response = await get('/alice/no-such-market', 'text/html,application/xhtml+xml')
    expect(response.status).toBe(404)
    expect(await response.text()).toContain('<title>Page not found</title>')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    // The route's own headers stay; those about the old body go.
    expect(response.headers.get('referrer-policy')).toBe('strict-origin')
    expect(response.headers.get('content-length')).toBeNull()
  })

  it('leaves data and asset requests alone', async () => {
    expect(await (await get('/_next/data/b/alice.json', 'text/html')).text()).toBe(
      'This page could not be found'
    )
    expect(await (await get('/missing.png', 'image/avif,image/*')).text()).toBe(
      'This page could not be found'
    )
  })
})
