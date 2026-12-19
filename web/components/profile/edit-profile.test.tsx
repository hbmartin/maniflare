// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { onTestFinished, test, vi } from 'vitest'

import type { User } from 'common/user'
import { EditProfile } from './edit-profile'

const state = vi.hoisted(() => ({
  uploads: [] as File[],
  saved: [] as unknown[],
  fail: true,
}))

vi.mock('web/hooks/use-user', () => ({ useUser: () => undefined }))
vi.mock('web/lib/api/api', () => ({
  api: vi.fn(),
  updateUser: async (update: unknown) => {
    state.saved.push(update)
  },
}))
vi.mock('web/lib/api/upload', () => ({
  uploadPublicImage: async (_username: string, file: File) => {
    state.uploads.push(file)
    if (state.fail) throw new Error('Failed to fetch dynamically imported module')
    return '/media/photo'
  },
}))
vi.mock('react-hot-toast', () => ({
  default: Object.assign(() => {}, {
    error: () => {},
    success: () => {},
    // As the library does: the toast follows the promise, which it hands back.
    promise: (promise: Promise<unknown>) => promise,
  }),
}))

const member = { id: 'me', username: 'me', name: 'Me', avatarUrl: '/media/old' } as User
const photo = () => new File(['x'], 'photo.png', { type: 'image/png' })

const settle = async () => {
  for (let i = 0; i < 5; i++) await act(async () => await Promise.resolve())
}

const pick = async (container: HTMLElement, file: File) => {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')
  assert.ok(input, 'the photo picker is there')
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await settle()
}

test('brings the photo picker back after an upload fails, for another try', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const container = document.createElement('div')
  const root = createRoot(container)
  onTestFinished(() => act(() => root.unmount()))
  act(() => root.render(<EditProfile user={member} />))

  await pick(container, photo())
  assert.equal(state.uploads.length, 1)
  assert.deepEqual(state.saved, [])
  assert.equal(container.querySelector('img')?.getAttribute('src'), '/media/old')

  state.fail = false
  await pick(container, photo())
  assert.equal(state.uploads.length, 2)
  assert.deepEqual(state.saved, [{ avatarUrl: '/media/photo' }])
  assert.equal(container.querySelector('img')?.getAttribute('src'), '/media/photo')
})
