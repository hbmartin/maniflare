// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { clearPersistentLocalState, getPersistentLocalState } from 'web/lib/util/persistent-local'
import { commentDraftKey, commentKey } from './draft-keys'
import { usePlainTextComposer, type PlainTextComposer } from './plain-text-composer'

// Each upload waits until the test finishes it.
const uploads = vi.hoisted(() => [] as ((url: string) => void)[])
vi.mock('web/lib/api/upload', () => ({
  uploadPublicImage: () => new Promise<string>((resolve) => uploads.push(resolve)),
}))

const IMAGE = 'https://cdn.example/photo.png'
const photo = () => new File(['x'], 'photo.png', { type: 'image/png' })

let roots: Root[] = []
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  clearPersistentLocalState()
})
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
  uploads.length = 0
  vi.useRealTimers()
})

type Seen = { composer?: PlainTextComposer }
function Composer(props: { draftKey: string; seen: Seen }) {
  props.seen.composer = usePlainTextComposer({ key: props.draftKey })
  return null
}

/** A composer saving its draft under `key`, as rendered last. */
function open(key: string) {
  const seen: Seen = {}
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  act(() => root.render(<Composer draftKey={key} seen={seen} />))
  return {
    get composer() {
      return seen.composer!
    },
    /** The same composer, moved to another draft. */
    move: (to: string) => act(() => root.render(<Composer draftKey={to} seen={seen} />)),
    close: () => {
      act(() => root.unmount())
      roots = roots.filter((r) => r !== root)
    },
  }
}

async function finishUpload() {
  await act(async () => {
    uploads.shift()!(IMAGE)
    await vi.advanceTimersByTimeAsync(1000)
  })
}

const draft = (key: string) => getPersistentLocalState(`plain-text ${key}`)

test('an upload lands in the open composer and its draft', async () => {
  const first = open('k1')
  act(() => first.composer.setValue('Look'))
  act(() => {
    first.composer.uploadImages([photo()])
  })
  expect(first.composer.uploading).toBe(true)
  await finishUpload()
  expect(first.composer.value).toBe(`Look\n${IMAGE}\n`)
  expect(first.composer.uploading).toBe(false)
  expect(draft('k1')).toBe(`Look\n${IMAGE}\n`)
})

test('an upload that finishes after its composer closed is dropped', async () => {
  const first = open('k2')
  act(() => first.composer.setValue('Before'))
  act(() => {
    first.composer.uploadImages([photo()])
  })
  first.close()
  expect(draft('k2')).toBe('Before')

  // The draft is opened again and edited while the upload runs.
  const second = open('k2')
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(second.composer.value).toBe('Before')
  act(() => second.composer.setValue('Edited'))
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(draft('k2')).toBe('Edited')

  await finishUpload()
  expect(second.composer.value).toBe('Edited')
  expect(draft('k2')).toBe('Edited')
})

test('an upload that finishes after its composer moved to another draft is dropped', async () => {
  const composer = open('k4')
  act(() => composer.composer.setValue('First'))
  act(() => {
    composer.composer.uploadImages([photo()])
  })
  composer.move('k5')
  await finishUpload()
  expect(composer.composer.value).toBe('First')
  expect(draft('k4')).toBe('First')
  expect(draft('k5')).toBeNull()
})

test('nothing saves once the composer has closed', async () => {
  const first = open('k3')
  act(() => first.composer.setValue('Kept'))
  first.close()
  first.composer.setValue('Late')
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(draft('k3')).toBe('Kept')
})

test("a Market's comment draft is kept where the discussion looks for it", async () => {
  // A top-level comment's composer saves here; a reply's elsewhere.
  expect(commentDraftKey('m1')).toBe('plain-text comment m1comment ')
  const topLevel = open(commentKey('m1'))
  act(() => topLevel.composer.setValue('Rain soon'))
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(getPersistentLocalState(commentDraftKey('m1'))).toBe('Rain soon')

  const reply = open(commentKey('m1', 'c1'))
  act(() => reply.composer.setValue('Agreed'))
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(getPersistentLocalState(commentDraftKey('m1'))).toBe('Rain soon')
})
