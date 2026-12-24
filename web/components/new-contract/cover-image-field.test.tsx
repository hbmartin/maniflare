// @vitest-environment happy-dom

import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, test, vi } from 'vitest'

import { CoverImageField, useCoverImageUpload, type CoverImageUpload } from './cover-image-field'

// Each upload waits until the test finishes it.
const uploads = vi.hoisted(
  () => [] as { file: File; resolve: (url: string) => void; reject: (e: Error) => void }[]
)
vi.mock('web/lib/api/upload', () => ({
  uploadPublicImage: (_username: string, file: File) =>
    new Promise<string>((resolve, reject) => uploads.push({ file, resolve, reject })),
}))

const PATH = '/media/user-images/u1/cake.png'
const image = (name = 'cake.png') => new File(['x'], name, { type: 'image/png' })

type Seen = { url?: string; upload?: CoverImageUpload }
function Form({ seen }: { seen: Seen }) {
  const [url, setUrl] = useState<string>()
  const upload = useCoverImageUpload(setUrl)
  Object.assign(seen, { url, upload })
  return <CoverImageField value={url} upload={upload} />
}

function render() {
  uploads.length = 0
  const seen: Seen = {}
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(<Form seen={seen} />))
  let mounted = true
  const unmount = () => {
    if (!mounted) return
    mounted = false
    act(() => root.unmount())
    host.remove()
  }
  onTestFinished(unmount)
  const button = (name: string) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === name)
  const pick = async (file: File) => {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  const error = () => host.querySelector('[role="alert"]')?.textContent
  return { seen, button, pick, error, unmount }
}

const finish = (url: string) => act(async () => uploads.shift()!.resolve(url))

test('uploads a cover image, then replaces or removes it', async () => {
  const { seen, button, pick } = render()
  expect(button('Remove image')).toBeUndefined()

  await pick(image())
  expect(button('Uploading…')!.disabled).toBe(true)
  expect(seen.upload!.uploading).toBe(true)
  await finish(PATH)
  expect(seen.url).toBe(PATH)
  expect(seen.upload!.uploading).toBe(false)

  await pick(image('pie.png'))
  expect(seen.url).toBe(PATH)
  await finish('/media/user-images/u1/pie.png')
  expect(seen.url).toBe('/media/user-images/u1/pie.png')

  expect(button('Replace image')).toBeDefined()
  act(() => button('Remove image')!.click())
  expect(seen.url).toBeUndefined()
  expect(button('Upload cover image')).toBeDefined()
})

test('says why an upload failed, and clears it on the next try', async () => {
  const { seen, button, pick, error } = render()
  await pick(image())
  await act(async () => uploads.shift()!.reject(new Error('File is over 20 MB')))
  expect(error()).toBe('File is over 20 MB')
  expect(seen.url).toBeUndefined()
  expect(button('Upload cover image')!.disabled).toBe(false)

  await pick(image())
  expect(error()).toBeUndefined()
})

test('refuses a file the server wouldn’t take as an image, without sending it', async () => {
  const { pick, error } = render()
  await pick(new File(['x'], 'rules.pdf', { type: 'application/pdf' }))
  expect(uploads).toEqual([])
  expect(error()).toBe('Choose a PNG, JPEG, GIF, WebP or AVIF image.')
})

test('an upload cancelled, or outlived by its form, sets nothing', async () => {
  const { seen, pick, button, unmount } = render()
  await pick(image())
  act(() => button('Cancel upload')!.click())
  expect(seen.upload!.uploading).toBe(false)
  await finish(PATH)
  expect(seen.url).toBeUndefined()

  // A replacement cancelled leaves the image there was.
  await pick(image())
  await finish(PATH)
  await pick(image('pie.png'))
  expect(button('Remove image')).toBeUndefined()
  // As when a reset or a draft replaces the form.
  act(() => seen.upload!.cancel())
  await finish('/media/user-images/u1/pie.png')
  expect(seen.url).toBe(PATH)

  // A failure after the form has gone isn't reported to it either.
  await pick(image())
  const pending = uploads.shift()!
  unmount()
  await act(async () => pending.reject(new Error('Upload failed')))
  expect(seen.url).toBe(PATH)
})
