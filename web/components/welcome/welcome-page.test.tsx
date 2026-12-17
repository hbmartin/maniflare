// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { User } from 'common/user'
import type { Welcome } from 'common/welcome'
import { WelcomePage } from './welcome-page'

const { api, leaveWelcome, track } = vi.hoisted(() => ({
  api: vi.fn(),
  leaveWelcome: vi.fn(),
  track: vi.fn(),
}))
vi.mock('web/lib/api/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('web/lib/api/api')>()),
  api,
}))
vi.mock('web/lib/auth/client', () => ({ leaveWelcome }))
vi.mock('web/lib/service/analytics', () => ({ track }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const user = { id: 'ada', username: 'ada', balance: 750 } as User
const market = {
  id: 'rain',
  slug: 'will-it-rain',
  creatorUsername: 'grace',
  question: 'Will it rain on Saturday?',
  prob: 0.64,
  traders: 12,
}

let root: Root | undefined
let host: HTMLElement
beforeEach(() => {
  api.mockReset()
  leaveWelcome.mockReset()
  api.mockImplementation(async (path: string) =>
    path === 'bet' ? { amount: 10, probAfter: 0.66, betId: 'b1' } : {}
  )
})
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
})

function mount(welcome: Welcome, next = '/', balance = user.balance, cleared = false) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() =>
    root!.render(
      <WelcomePage user={{ ...user, balance }} welcome={welcome} next={next} cleared={cleared} />
    )
  )
}

const text = () => host.textContent ?? ''
// A button, or a link that acts as one (Skip, and Continue with no market).
const button = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement | HTMLAnchorElement>('button, a')].find(
    (b) => b.textContent === name
  ) as HTMLButtonElement | undefined
const click = async (name: string) => {
  const target = button(name)
  if (!target) throw new Error(`No ${name} button`)
  await act(async () => target.click())
}
const updates = () => api.mock.calls.filter(([path]) => path === 'me/update')

test('says what the invitation gave, and reads the busiest market’s chance', () => {
  mount({ startingMana: 750, market })
  expect(host.querySelector('h1')?.textContent).toBe('Welcome')
  expect(text()).toContain('Ṁ750')
  expect(text()).toContain('70% means the market expects it about 7 times out of 10')
  expect(text()).toContain('Will it rain on Saturday?')
  expect(text()).toContain('64%')
  expect(text()).toContain('The club expects it about 6 times out of 10.')
  expect(text()).toContain('12 traders')
  expect(host.querySelector('[data-slot="welcome-backdrop"]')).not.toBeNull()
  // Ṁ10 is chosen to begin with.
  const chosen = host.querySelector('[role="radio"][aria-checked="true"]')
  expect(chosen?.textContent).toBe('Ṁ10')
})

test('calls a market nobody has bet on just an open one', () => {
  mount({ startingMana: 750, market: { ...market, traders: 0 } })
  expect(text()).toContain('A market open now')
  expect(text()).not.toContain('busiest')
  expect(text()).not.toContain('traders')
})

test('places the first bet, says it in words, and goes on', async () => {
  mount({ startingMana: 750, market })
  await click('Bet YES')
  expect(api).toHaveBeenCalledWith('bet', { contractId: 'rain', amount: 10, outcome: 'YES' })
  expect(text()).toContain('You bet Ṁ10 on YES. The chance is now 66%.')
  expect(button('Bet YES')).toBeUndefined()
  // The bet finishes the welcome: a reload goes on.
  expect(updates()).toEqual([['me/update', { shouldShowWelcome: false }]])

  await click('Go to Markets')
  expect(leaveWelcome).toHaveBeenCalledWith('/')
  expect(updates()).toHaveLength(1)
})

test('shows why a bet didn’t go through, and lets the Member try again', async () => {
  api.mockImplementation(async () => {
    throw new Error('This market is closed.')
  })
  mount({ startingMana: 750, market })
  await click('Bet NO')
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('This market is closed.')
  expect(button('Bet NO')?.disabled).toBe(false)
  expect(updates()).toEqual([])
})

test('Skip clears the welcome and goes on to where the Member was going', async () => {
  mount({ startingMana: 750, market }, '/grace/will-it-rain')
  // A link to where it goes, so it works before the page's script loads.
  expect(button('Skip')?.getAttribute('href')).toBe('/grace/will-it-rain')
  await click('Skip')
  expect(updates()).toEqual([['me/update', { shouldShowWelcome: false }]])
  expect(leaveWelcome).toHaveBeenCalledWith('/grace/will-it-rain')
})

test('with no open market, says markets show on Markets instead of a bet', async () => {
  mount({ startingMana: 750, market: null })
  expect(text()).toContain('No market is open yet')
  expect(text()).not.toContain('busiest market')
  expect(button('Bet YES')).toBeUndefined()
  expect(button('Go to Markets')?.getAttribute('href')).toBe('/')
  await click('Go to Markets')
  expect(leaveWelcome).toHaveBeenCalledWith('/')
})

test('without mana, offers no bet', () => {
  mount({ startingMana: 0, market }, '/', 0)
  expect(text()).toContain('Your invitation came without mana.')
  expect(button('Bet YES')).toBeUndefined()
  expect(button('Go to Markets')).toBeDefined()
})

test('once the server has cleared the welcome, leaving asks nothing more', async () => {
  mount({ startingMana: 750, market }, '/', user.balance, true)
  await click('Bet YES')
  await click('Go to Markets')
  expect(updates()).toEqual([])
  expect(leaveWelcome).toHaveBeenCalledWith('/')
})

test('leaving straight after the first bet waits for its clear to finish', async () => {
  let finish = () => {}
  api.mockImplementation(async (path: string) => {
    if (path === 'bet') return { amount: 10, probAfter: 0.66, betId: 'b1' }
    await new Promise<void>((resolve) => (finish = resolve))
    return {}
  })
  mount({ startingMana: 750, market })
  await click('Bet YES')
  await click('Go to Markets')
  // Navigating now would cancel the request still in flight.
  expect(leaveWelcome).not.toHaveBeenCalled()
  await act(async () => finish())
  expect(leaveWelcome).toHaveBeenCalledWith('/')
  expect(updates()).toHaveLength(1)
})
