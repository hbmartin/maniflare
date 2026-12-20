// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

const server = vi.hoisted(() => ({ reads: 0, day: undefined as string | undefined }))
vi.mock('web/lib/api/api', () => ({
  api: async () => {
    server.reads++
    return { birthdays: [], ...(server.day !== undefined && { day: server.day }) }
  },
}))
vi.mock('common/instance-timezone', () => ({ instanceTimezone: () => 'UTC' }))

// The store keeps its read for the page: each test starts a fresh page.
beforeEach(() => {
  vi.resetModules()
  server.reads = 0
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => vi.useRealTimers())

async function avatars() {
  const { AvatarBadge } = await import('./club-badges')
  return async () => {
    const host = document.createElement('div')
    const root = createRoot(host)
    await act(async () => root.render(<AvatarBadge member="u1" />))
    onTestFinished(() => act(() => root.unmount()))
  }
}

test('a read the server counted on yesterday is read again after midnight', async () => {
  const show = await avatars()
  vi.setSystemTime(new Date('2026-12-21T00:00:01Z'))
  // Read just before midnight, it lands just after.
  server.day = '2026-12-20'
  await show()
  expect(server.reads).toBe(1)
  server.day = '2026-12-21'
  await show()
  expect(server.reads).toBe(2)
  await show()
  expect(server.reads).toBe(2)
})

test('a server a moment ahead, already on tomorrow, isn’t read again and again', async () => {
  const show = await avatars()
  vi.setSystemTime(new Date('2026-12-20T23:59:59Z'))
  server.day = '2026-12-21'
  await show()
  await show()
  await show()
  expect(server.reads).toBe(1)
})

test('a server that doesn’t say its day counts as today here', async () => {
  const show = await avatars()
  vi.setSystemTime(new Date('2026-12-20T12:00:00Z'))
  server.day = undefined
  await show()
  await show()
  expect(server.reads).toBe(1)
})
