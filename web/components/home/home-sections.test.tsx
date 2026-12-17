// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import type { HomeSummary, NeedsYou, NeedsYouMarket } from 'common/home'
import type { User } from 'common/user'
import { HomeSections } from './home-sections'

const api = vi.hoisted(() => vi.fn(() => new Promise(() => {})))
vi.mock('web/lib/api/api', () => ({ api }))
vi.mock('next/link', () => ({
  default: (props: { href: string; children: React.ReactNode }) => (
    <a href={props.href}>{props.children}</a>
  ),
}))

afterEach(() => {
  document.cookie = 'maniflare-needs-you-open=; Max-Age=0; Path=/'
})

const DAY = 24 * 60 * 60 * 1000
const market = (id: string, closeTime: number): NeedsYouMarket => ({
  id,
  slug: id,
  creatorUsername: 'alice',
  question: 'Market ' + id,
  closeTime,
  waiting: 1,
})
const needsYou: NeedsYou = {
  toResolve: [market('a', Date.now() - DAY), market('b', Date.now() - DAY)],
  closingSoon: [market('c', Date.now() + DAY), market('d', Date.now() + DAY)],
}
const user = { id: 'member' } as User
const summary = { checklist: {} } as HomeSummary

async function show(open?: boolean) {
  const container = document.createElement('div')
  const root = createRoot(container)
  await act(async () =>
    root.render(
      <HomeSections
        user={user}
        needsYou={needsYou}
        summary={summary}
        choices={{ needsYouOpen: open, getStartedDismissed: true }}
      />
    )
  )
  const section = () => container.querySelector('[aria-labelledby="needs-you-title"]')!
  return {
    questions: () =>
      [...section().querySelectorAll('li a:first-child')].map((link) => link.textContent),
    toggle: () => section().querySelector('button[aria-expanded]') as HTMLButtonElement,
    unmount: () => act(() => root.unmount()),
  }
}

test('Needs you shows its first two rows, and the rest on request, remembered here', async () => {
  const home = await show()
  expect(home.questions()).toEqual(['Market a', 'Market b'])
  expect(home.toggle().textContent).toBe('2 more')
  expect(home.toggle().getAttribute('aria-expanded')).toBe('false')

  await act(async () => home.toggle().click())
  expect(home.questions()).toEqual(['Market a', 'Market b', 'Market c', 'Market d'])
  expect(home.toggle().textContent).toBe('Show less')
  expect(document.cookie).toContain('maniflare-needs-you-open=member')

  await act(async () => home.toggle().click())
  expect(home.questions()).toEqual(['Market a', 'Market b'])
  expect(document.cookie).not.toContain('maniflare-needs-you-open=member')
  home.unmount()
})

test('Needs you opens as the Member left it', async () => {
  const home = await show(true)
  expect(home.questions()).toEqual(['Market a', 'Market b', 'Market c', 'Market d'])
  expect(home.toggle().getAttribute('aria-expanded')).toBe('true')
  home.unmount()
})

test('"N more" moves focus to the first row it reveals, so Tab goes on through them', async () => {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () =>
    root.render(
      <HomeSections
        user={user}
        needsYou={needsYou}
        summary={summary}
        choices={{ getStartedDismissed: true }}
      />
    )
  )
  const toggle = container.querySelector('button[aria-expanded]') as HTMLButtonElement
  toggle.focus()
  await act(async () => toggle.click())
  expect(document.activeElement?.textContent).toBe('Market c')
  // Showing less leaves focus on the button.
  toggle.focus()
  await act(async () => toggle.click())
  expect(document.activeElement).toBe(toggle)
  act(() => root.unmount())
  container.remove()
})
