import { exports } from 'cloudflare:workers'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import {
  apiCall,
  captureLogs,
  json,
  member,
  ORIGIN,
  operatorMember,
  type Member,
} from './helpers'

// The editor's helpers through the Worker: uploads to R2 and serving them
// to members, GIF search and link previews.

beforeAll(captureLogs)

// A 1x1 transparent PNG.
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  ),
  (c) => c.charCodeAt(0)
)

const request = (
  path: string,
  init: { cookie?: string; body?: FormData; headers?: Record<string, string> }
) =>
  exports.default.fetch(
    new Request(ORIGIN + path, {
      method: init.body ? 'POST' : 'GET',
      headers: {
        origin: ORIGIN,
        ...(init.cookie ? { cookie: init.cookie } : {}),
        ...init.headers,
      },
      body: init.body,
    })
  )

const form = (file?: Blob, name = 'file.png') => {
  const data = new FormData()
  if (file) data.set('file', file, name)
  return data
}

describe('uploads', () => {
  let alice: Member
  let url: string

  beforeAll(async () => {
    await operatorMember()
    alice = await member('alice')
  })

  it('stores an image and links it', async () => {
    const res = await request('/api/upload', {
      cookie: alice.cookie,
      body: form(new Blob([PNG], { type: 'image/png' })),
    })
    url = (await json(res)).url
    expect(url).toMatch(
      new RegExp(`^/media/user-images/${alice.id}/[\\w-]+\\.png$`)
    )
  })

  it('refuses files it would not serve safely, or too big', async () => {
    const upload = (file?: Blob, name?: string) =>
      request('/api/upload', { cookie: alice.cookie, body: form(file, name) })
    await json(
      await upload(new Blob(['<svg/>'], { type: 'image/svg+xml' }), 'x.svg'),
      400
    )
    await json(await upload(), 400)
    await json(
      await upload(
        new Blob([new Uint8Array(2 * 1024 ** 2 + 1)], {
          type: 'application/pdf',
        }),
        'big.pdf'
      ),
      413
    )
    await json(
      await request('/api/upload', {
        body: form(new Blob([PNG], { type: 'image/png' })),
      }),
      401
    )
  })

  it('serves a file to members only, and revalidates it', async () => {
    const res = await request(url, { cookie: alice.cookie })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('cache-control')).toContain('private')
    expect(res.headers.get('content-security-policy')).toContain('sandbox')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG)

    const again = await request(url, {
      cookie: alice.cookie,
      headers: { 'if-none-match': res.headers.get('etag')! },
    })
    expect(again.status).toBe(304)

    await json(await request(url, {}), 401)
    await json(
      await request('/media/user-images/x/nope.png', { cookie: alice.cookie }),
      404
    )
    await json(
      await request('/media/user-images/%2e%2e/secrets', {
        cookie: alice.cookie,
      }),
      404
    )
  })
})

describe('editor helpers', () => {
  let bob: Member

  beforeAll(async () => {
    bob = await member('bob')
  })

  it('says GIF search is off without a Giphy key', async () => {
    expect(
      await json(await apiCall(bob, 'searchgiphy', { term: 'cat', limit: 5 }))
    ).toEqual({ status: 'failure', data: 'Missing GIPHY API key' })
  })

  it("reads a page's Open Graph tags for its link card", async () => {
    const realFetch = globalThis.fetch
    const page = `<html><head><title>Fallback</title>
      <meta property="og:title" content="Rain &amp; shine">
      <meta property="og:image" content="/cover.png">
      <meta name="description" content="Tomorrow&#39;s forecast">
      </head><body><p>${'x'.repeat(10_000)}</p></body></html>`
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) =>
        String(input instanceof Request ? input.url : input).startsWith(
          'https://news.example/'
        )
          ? new Response(page, {
              headers: { 'content-type': 'text/html; charset=utf-8' },
            })
          : realFetch(input, init)
      )
    try {
      expect(
        await json(
          await apiCall(bob, 'fetch-link-preview', {
            url: 'https://news.example/today',
          })
        )
      ).toEqual({
        url: 'https://news.example/today',
        title: 'Rain & shine',
        description: "Tomorrow's forecast",
        image: 'https://news.example/cover.png',
      })
    } finally {
      spy.mockRestore()
    }
  })

  it('fails a link preview for something that is not a link', async () => {
    await json(
      await apiCall(bob, 'fetch-link-preview', { url: 'not a link' }),
      500
    )
  })
})
