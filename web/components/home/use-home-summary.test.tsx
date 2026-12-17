// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import type { HomeSummary } from 'common/home'
import type { User } from 'common/user'
import { useHomeSummary } from './use-home-summary'

const api = vi.hoisted(() => vi.fn())
vi.mock('web/lib/api/api', () => ({ api }))

afterEach(() => api.mockReset())

const figures = (netWorth: number) => ({ netWorth }) as HomeSummary
const user = { id: 'member', balance: 100 } as User

function mount(rendered: HomeSummary | undefined, member = user) {
  let summary: HomeSummary | undefined
  function Home(props: { member: User }) {
    summary = useHomeSummary(props.member, rendered)
    return null
  }
  const root = createRoot(document.createElement('div'))
  return {
    render: async (next = member) => {
      await act(async () => root.render(<Home member={next} />))
      return summary?.netWorth
    },
    unmount: () => act(() => root.unmount()),
  }
}

test('Home shows the figures it read, then the ones it rendered with, then the stored ones', async () => {
  // The first visit renders with figures, and reads none.
  const first = mount(figures(1))
  expect(await first.render()).toBe(1)
  expect(api).not.toHaveBeenCalled()
  // A bet changes the balance: the figures are read again.
  api.mockResolvedValueOnce(figures(2))
  expect(await first.render({ ...user, balance: 90 })).toBe(2)
  first.unmount()

  // Coming back renders fresh figures, which beat the ones stored last time.
  const second = mount(figures(3))
  expect(await second.render()).toBe(3)
  second.unmount()

  // A Home the server couldn't render figures for shows the stored ones
  // while it reads them.
  let finish!: (summary: HomeSummary) => void
  api.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
  const third = mount(undefined)
  expect(await third.render()).toBe(3)
  await act(async () => finish(figures(4)))
  expect(await third.render()).toBe(4)
  third.unmount()
})
