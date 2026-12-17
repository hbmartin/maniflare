import { exports } from 'cloudflare:workers'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { apiCall, captureLogs, json, member, ORIGIN, operatorMember, type Member } from './helpers'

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

/** A body whose length isn't known until it has been read. */
const unsized = (bytes: Uint8Array) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 64 * 1024)
        controller.enqueue(bytes.slice(i, i + 64 * 1024))
      controller.close()
    },
  })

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
    expect(url).toMatch(new RegExp(`^/media/user-images/${alice.id}/[\\w-]+\\.png$`))
  })

  it('refuses files it would not serve safely, or too big', async () => {
    const upload = (file?: Blob, name?: string) =>
      request('/api/upload', { cookie: alice.cookie, body: form(file, name) })
    await json(await upload(new Blob(['<svg/>'], { type: 'image/svg+xml' }), 'x.svg'), 400)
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
    // A body of unknown length isn't read: the form would be read whole.
    const streamed = new Response(form(new Blob([PNG], { type: 'image/png' })))
    const bytes = new Uint8Array(await streamed.arrayBuffer())
    await json(
      await exports.default.fetch(
        new Request(ORIGIN + '/api/upload', {
          method: 'POST',
          headers: {
            origin: ORIGIN,
            cookie: alice.cookie,
            'content-type': streamed.headers.get('content-type')!,
          },
          body: unsized(bytes),
        })
      ),
      411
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
    await json(await request('/media/user-images/x/nope.png', { cookie: alice.cookie }), 404)
    await json(
      await request('/media/user-images/%2e%2e/secrets', {
        cookie: alice.cookie,
      }),
      404
    )
    await json(await request('/media/user-images/%E0%A4%A', { cookie: alice.cookie }), 400)
  })
})

describe('request checks', () => {
  let carl: Member

  beforeAll(async () => {
    carl = await member('carl')
  })

  const post = (body: string, headers: Record<string, string> = {}) =>
    exports.default.fetch(
      new Request(ORIGIN + '/api/searchgiphy', {
        method: 'POST',
        headers: {
          cookie: carl.cookie,
          'content-type': 'application/json',
          ...headers,
        },
        body,
      })
    )
  const search = JSON.stringify({ term: 'cat', limit: 5 })

  it('refuses a write sent from another site', async () => {
    await json(await post(search, { origin: 'https://elsewhere.example' }), 403)
    await json(await post(search, { origin: 'null' }), 403)
    // From the instance's own pages, or from a script, which sends no Origin.
    const res = await post(search, { origin: ORIGIN })
    await json(res)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    await json(await post(search))
  })

  it('takes a JSON object of at most a megabyte', async () => {
    const big = JSON.stringify({ term: 'x'.repeat(1024 * 1024), limit: 5 })
    await json(await post(big), 413)
    // A body of unknown length is counted as it is read.
    const stream = unsized(new TextEncoder().encode(big))
    await json(
      await exports.default.fetch(
        new Request(ORIGIN + '/api/searchgiphy', {
          method: 'POST',
          headers: { cookie: carl.cookie, 'content-type': 'application/json' },
          body: stream,
        })
      ),
      413
    )
    await json(await post('[]'), 400)
    await json(await post('"cat"'), 400)
    await json(await post('{nope'), 400)
  })
})

describe('editor helpers', () => {
  let bob: Member

  beforeAll(async () => {
    bob = await member('bob')
  })

  it('says GIF search is off without a Giphy key', async () => {
    expect(await json(await apiCall(bob, 'searchgiphy', { term: 'cat', limit: 5 }))).toEqual({
      status: 'failure',
      data: 'Missing GIPHY API key',
    })
  })

  it("reads a page's Open Graph tags for its link card", async () => {
    const realFetch = globalThis.fetch
    const page = `<html><head><title>Fallback</title>
      <meta property="og:title" content="Rain &amp; shine">
      <meta property="og:image" content="/cover.png">
      <meta name="description" content="Tomorrow&#39;s forecast">
      </head><body><p>${'x'.repeat(10_000)}</p></body></html>`
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) =>
      String(input instanceof Request ? input.url : input).startsWith('https://news.example/')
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

  it('follows a few redirects to http(s) pages, and reads only so much', async () => {
    const realFetch = globalThis.fetch
    const head = (title: string, extra = '') => `<html><head><title>${title}</title>${extra}`
    const pages: Record<string, () => Response> = {
      'https://a.example/': () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://b.example/landing' },
        }),
      'https://b.example/landing': () =>
        new Response(
          head('Landed', '<meta property="og:image" content="javascript:alert(1)"></head>'),
          { headers: { 'content-type': 'text/html' } }
        ),
      'https://c.example/': () =>
        new Response(null, {
          status: 301,
          headers: { location: 'file:///etc/passwd' },
        }),
      // A head that never ends.
      'https://d.example/': () =>
        new Response(
          new ReadableStream({
            pull(controller) {
              controller.enqueue(new TextEncoder().encode(head('Endless') + 'x'.repeat(65_536)))
            },
          }),
          { headers: { 'content-type': 'text/html' } }
        ),
    }
    const fetched: string[] = []
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      if (!pages[url]) return realFetch(input, init)
      fetched.push(url)
      return pages[url]()
    })
    const preview = (url: string) => apiCall(bob, 'fetch-link-preview', { url })
    try {
      expect(await json(await preview('https://a.example/'))).toEqual({
        url: 'https://a.example/',
        title: 'Landed',
      })
      await json(await preview('https://c.example/'), 500)
      expect(await json(await preview('https://d.example/'))).toMatchObject({
        title: expect.stringMatching(/^Endless/),
      })
      expect(fetched).toEqual([
        'https://a.example/',
        'https://b.example/landing',
        'https://c.example/',
        'https://d.example/',
      ])
    } finally {
      spy.mockRestore()
    }
  })

  it('marks a link to an image as one, without reading the image', async () => {
    const realFetch = globalThis.fetch
    let pulled = 0
    let cancelled = false
    const image = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++
        controller.enqueue(new Uint8Array(65_536))
      },
      cancel() {
        cancelled = true
      },
    })
    const spy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input, init) =>
        String(input instanceof Request ? input.url : input) === 'https://img.example/photo'
          ? new Response(image, { headers: { 'content-type': 'image/jpeg' } })
          : realFetch(input, init)
      )
    try {
      expect(
        await json(await apiCall(bob, 'fetch-link-preview', { url: 'https://img.example/photo' }))
      ).toEqual({
        url: 'https://img.example/photo',
        title: '',
        image: 'https://img.example/photo',
        isImage: true,
      })
      expect(cancelled).toBe(true)
      // A stream may pull ahead once as it starts; it never reads on.
      expect(pulled).toBeLessThanOrEqual(1)
    } finally {
      spy.mockRestore()
    }
  })

  it('fails a link preview for something that is not a link', async () => {
    await json(await apiCall(bob, 'fetch-link-preview', { url: 'not a link' }), 500)
  })
})
