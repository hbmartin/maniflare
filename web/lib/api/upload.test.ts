// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

import { uploadPublicImage } from 'web/lib/api/upload'

// The compressor, which loads only for an image over 1 MB: it hands back a
// smaller file.
const compressed = vi.hoisted(() => [] as File[])
vi.mock('compressorjs', () => ({
  default: class {
    constructor(file: File, options: { success: (result: File) => void }) {
      compressed.push(file)
      options.success(new File(['small'], file.name, { type: 'image/jpeg' }))
    }
  },
}))

// What each upload sent, answered at once.
const sent: File[] = []
class FakeRequest {
  status = 200
  responseText = JSON.stringify({ url: '/media/image' })
  upload = { onprogress: null }
  withCredentials = false
  onload?: () => void
  onerror?: () => void
  open() {}
  send(form: FormData) {
    sent.push(form.get('file') as File)
    this.onload?.()
  }
}
beforeEach(() => {
  vi.stubGlobal('XMLHttpRequest', FakeRequest)
})
afterEach(() => {
  vi.unstubAllGlobals()
  compressed.length = 0
  sent.length = 0
})

const image = (bytes: number) =>
  new File([new Uint8Array(bytes)], 'photo.png', { type: 'image/png' })

test('compresses an image over 1 MB before sending it', async () => {
  const large = image(2 * 1024 ** 2)
  expect(await uploadPublicImage('member', large)).toBe('/media/image')
  expect(compressed).toEqual([large])
  expect(sent.map((file) => file.size)).toEqual([5])
})

test('sends a small image as it is', async () => {
  const small = image(1024)
  expect(await uploadPublicImage('member', small)).toBe('/media/image')
  expect(compressed).toEqual([])
  expect(sent).toEqual([small])
})

test('sends an image as it is when the compressor fails to load', async () => {
  vi.resetModules()
  vi.doMock('compressorjs', () => {
    throw new Error('Failed to fetch dynamically imported module')
  })
  onTestFinished(() => {
    vi.doUnmock('compressorjs')
  })
  const { uploadPublicImage: upload } = await import('web/lib/api/upload')
  const large = image(2 * 1024 ** 2)
  expect(await upload('member', large)).toBe('/media/image')
  expect(sent).toEqual([large])
})
