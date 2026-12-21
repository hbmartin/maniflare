// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

import type { ClubBadges } from 'common/club-badges'

const HOUR = 3_600_000
// What the server answers next, and how long it takes to.
const server = vi.hoisted(() => ({
  reads: 0,
  answers: [] as (Partial<ClubBadges> | 'fail')[],
  takes: 50,
}))
vi.mock('web/lib/api/api', () => ({
  api: async () => {
    server.reads++
    const answer = server.answers.shift() ?? 'fail'
    await new Promise((resolve) => setTimeout(resolve, server.takes))
    if (answer === 'fail') throw new Error('offline')
    return { birthdays: [], dayEndsIn: 12 * HOUR, ...answer }
  },
}))

const ada = { id: 'ada', username: 'ada' }

// The store keeps its read for the page: each test starts a fresh page.
beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  Object.assign(server, { reads: 0, answers: [], takes: 50 })
})
afterEach(() => vi.useRealTimers())

// One avatar, for Ada, left on the screen; whether it wears the party hat.
async function show() {
  const { AvatarBadge } = await import('./club-badges')
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<AvatarBadge member="ada" />))
  let mounted = true
  const hide = () => {
    if (mounted) act(() => root.unmount())
    mounted = false
  }
  onTestFinished(hide)
  return { hat: () => host.querySelector('.avatar-badge') !== null, hide }
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

test('a page left open reads the badges again as the day ends', async () => {
  server.answers = [{ birthdays: [ada], dayEndsIn: HOUR }, { birthdays: [] }]
  const avatar = await show()
  await pass(100)
  expect(avatar.hat()).toBe(true)
  // The answer landed at 50 ms, so its day ends 50 ms after this.
  await pass(HOUR - 100)
  expect(avatar.hat()).toBe(true)
  // The hat comes off as the day ends, with no other mount or visit, and the
  // new day is read a second later.
  await pass(50)
  expect(avatar.hat()).toBe(false)
  await pass(900)
  expect(server.reads).toBe(1)
  await pass(150)
  expect(server.reads).toBe(2)
  expect(avatar.hat()).toBe(false)
})

test('a timer that runs a moment early still takes the party hat off', async () => {
  server.answers = [{ birthdays: [ada], dayEndsIn: HOUR }, { birthdays: [] }]
  // The timer set for the day's end runs 2 ms before it.
  const { setTimeout } = globalThis
  const early = vi.spyOn(globalThis, 'setTimeout')
  early.mockImplementation((run, ms) => setTimeout(run, ms === HOUR ? HOUR - 2 : ms))
  onTestFinished(() => early.mockRestore())
  const avatar = await show()
  await pass(100)
  await pass(HOUR - 52)
  expect(avatar.hat()).toBe(true)
  await pass(2)
  expect(avatar.hat()).toBe(false)
})

test('a clock set back doesn’t keep yesterday’s party hat on', async () => {
  server.answers = [{ birthdays: [ada], dayEndsIn: HOUR }, { birthdays: [] }]
  const avatar = await show()
  await pass(HOUR - 1000)
  expect(avatar.hat()).toBe(true)
  // The computer corrects its clock by five minutes just before midnight.
  vi.setSystemTime(Date.now() - 5 * 60_000)
  await pass(1000 + 50)
  expect(avatar.hat()).toBe(false)
  expect(server.reads).toBe(1)
  await pass(1000)
  expect(server.reads).toBe(2)
  expect(avatar.hat()).toBe(false)
})

test('a day that ended while the computer slept takes its party hat off', async () => {
  server.answers = [{ birthdays: [ada], dayEndsIn: HOUR }, 'fail']
  const avatar = await show()
  await pass(100)
  expect(avatar.hat()).toBe(true)
  // Asleep, the clock moves on, but the page's timers don't.
  vi.setSystemTime(Date.now() + HOUR)
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  expect(avatar.hat()).toBe(false)
  expect(server.reads).toBe(2)
})

test('an answer whose day ended on the way isn’t shown, and is read again', async () => {
  server.takes = 400
  server.answers = [
    { birthdays: [ada], dayEndsIn: 300 },
    { birthdays: [], dayEndsIn: 24 * HOUR },
  ]
  const avatar = await show()
  await pass(400)
  // Yesterday's party hat never shows.
  expect(avatar.hat()).toBe(false)
  await pass(1000 + 400)
  expect(server.reads).toBe(2)
  expect(avatar.hat()).toBe(false)
})

test('with no avatar shown, the day’s end reads nothing', async () => {
  server.answers = [{ birthdays: [ada], dayEndsIn: HOUR }]
  const avatar = await show()
  await pass(100)
  avatar.hide()
  await pass(2 * HOUR)
  expect(server.reads).toBe(1)
})

test('a failing read is tried again a few times, then waits for the page to be shown', async () => {
  await show()
  await pass(24 * HOUR)
  expect(server.reads).toBe(6)
})

test('a failed read at the day’s end still takes yesterday’s party hat off', async () => {
  server.answers = [{ birthdays: [ada], dayEndsIn: HOUR }, 'fail']
  const avatar = await show()
  await pass(100)
  expect(avatar.hat()).toBe(true)
  await pass(HOUR + 1000)
  // The next day's read failed.
  expect(server.reads).toBe(2)
  expect(avatar.hat()).toBe(false)
})

test('an avatar shown after the day ended never wears its party hat', async () => {
  server.answers = [{ birthdays: [ada], dayEndsIn: HOUR }]
  const first = await show()
  await pass(100)
  expect(first.hat()).toBe(true)
  first.hide()
  await pass(2 * HOUR)
  // The next day's read is on its way, and fails.
  const again = await show()
  expect(again.hat()).toBe(false)
  await pass(100)
  expect(again.hat()).toBe(false)
})

test('a failed first read is tried again for an avatar shown within its wait', async () => {
  server.answers = ['fail', { birthdays: [ada] }]
  const first = await show()
  await pass(10_000)
  expect(server.reads).toBe(1)
  // Away from the club's avatars for a moment, then back before the retry.
  first.hide()
  await pass(10_000)
  const again = await show()
  await pass(10_100)
  expect(server.reads).toBe(2)
  expect(again.hat()).toBe(true)
})

test('a read out as the day ends, which fails, still takes the party hat off', async () => {
  server.answers = [{ birthdays: [ada], dayEndsIn: HOUR }, 'fail', { birthdays: [] }]
  const avatar = await show()
  await pass(HOUR - 1000)
  expect(avatar.hat()).toBe(true)
  // Read again just before midnight, and slow to fail.
  server.takes = 5000
  const { refreshClubBadges } = await import('./club-badges')
  await act(async () => refreshClubBadges())
  await pass(2100)
  // Past midnight, with the read still out.
  expect(server.reads).toBe(2)
  expect(avatar.hat()).toBe(false)
  // It fails, and the new day is read at the usual retry.
  await pass(3000 + 30_000 + 5000)
  expect(server.reads).toBe(3)
  expect(avatar.hat()).toBe(false)
})

test('a read out as the day ends, which fails at once, doesn’t delay the new day’s', async () => {
  server.answers = [{ birthdays: [], dayEndsIn: HOUR }, 'fail', { birthdays: [ada] }]
  const avatar = await show()
  // The day ends 50 ms into the hour. Read again 100 ms before, failing after.
  await pass(HOUR - 50)
  server.takes = 600
  const { refreshClubBadges } = await import('./club-badges')
  await act(async () => refreshClubBadges())
  await pass(650)
  expect(server.reads).toBe(2)
  // The new day is read a second after the last ended, not at the retry.
  await pass(400)
  expect(server.reads).toBe(2)
  await pass(100)
  expect(server.reads).toBe(3)
  await pass(600)
  expect(avatar.hat()).toBe(true)
})

test('the day’s end is read though a refresh before it ran out of retries', async () => {
  const MINUTE = 60_000
  server.answers = [{ birthdays: [ada], dayEndsIn: 9 * MINUTE }]
  const first = await show()
  // A refresh before midnight, and all its retries, fail.
  await pass(MINUTE)
  const { refreshClubBadges } = await import('./club-badges')
  await act(async () => refreshClubBadges())
  await pass(4 * MINUTE)
  expect(server.reads).toBe(7)
  // Away and back, with the last answer still fresh, and the API is back.
  first.hide()
  const again = await show()
  expect(again.hat()).toBe(true)
  server.answers = [{ birthdays: [] }]
  await pass(4 * MINUTE + 1200)
  expect(server.reads).toBe(8)
  expect(again.hat()).toBe(false)
})
