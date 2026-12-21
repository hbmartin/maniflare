// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, test, vi } from 'vitest'

import type { User } from 'common/user'
import { BirthdaySetting } from './club-settings'

const writes = vi.hoisted(() => [] as { birthday: string; resolve: () => void }[])
vi.mock('web/lib/api/api', () => ({
  api: (_: string, props: { birthday: string }) =>
    new Promise<void>((resolve) => writes.push({ birthday: props.birthday, resolve })),
}))
vi.mock('./club-badges', () => ({ refreshClubBadges: () => {} }))

// The saves queue for the page, per Member: each test has its own.
const member = (id: string, birthday: string) => ({ id, birthday }) as User

function open(user: User) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const show = (u: User) => act(() => root.render(<BirthdaySetting user={u} />))
  show(user)
  let mounted = true
  const close = () => {
    if (mounted) act(() => root.unmount())
    mounted = false
    host.remove()
  }
  onTestFinished(close)
  const select = (name: string) =>
    host.querySelector<HTMLSelectElement>(`select[aria-label="Birthday ${name}"]`)!
  const date = () => [select('month').value, select('day').value]
  const pick = (name: string, value: string) =>
    act(() => {
      select(name).value = value
      select(name).dispatchEvent(new Event('change', { bubbles: true }))
    })
  return { show, close, date, pick }
}

test('Settings opened while a save is on its way shows it, and builds on it', async () => {
  writes.length = 0
  const first = open(member('mary', '03-05'))
  first.pick('month', '04')
  await act(async () => {})
  first.close()
  // Opened again before the save lands: the profile still says March 5.
  const again = open(member('mary', '03-05'))
  expect(again.date()).toEqual(['04', '05'])
  await act(async () => writes[0].resolve())
  // The live profile catches up.
  again.show(member('mary', '04-05'))
  expect(again.date()).toEqual(['04', '05'])
  again.pick('day', '07')
  await act(async () => {})
  expect(writes.map((w) => w.birthday)).toEqual(['04-05', '04-07'])
  await act(async () => writes[1].resolve())
})

test('a save that lands before the profile has it still shows, and the next change builds on it', async () => {
  writes.length = 0
  const first = open(member('nora', '03-05'))
  first.pick('month', '04')
  await act(async () => {})
  first.close()
  const again = open(member('nora', '03-05'))
  // The save lands; the live profile still says March 5.
  await act(async () => writes[0].resolve())
  expect(again.date()).toEqual(['04', '05'])
  again.pick('day', '07')
  await act(async () => {})
  expect(writes.map((w) => w.birthday)).toEqual(['04-05', '04-07'])
  await act(async () => writes[1].resolve())
})

test('once the profile has the saved birthday, its later changes show', async () => {
  writes.length = 0
  const first = open(member('otto', '03-05'))
  first.pick('month', '04')
  await act(async () => {})
  first.close()
  const again = open(member('otto', '03-05'))
  await act(async () => writes[0].resolve())
  expect(again.date()).toEqual(['04', '05'])
  again.show(member('otto', '04-05'))
  // Changed in another tab.
  again.show(member('otto', '06-10'))
  expect(again.date()).toEqual(['06', '10'])
})

test('an untouched form follows the profile as it changes', () => {
  const form = open(member('frank', '03-05'))
  form.show(member('frank', '06-10'))
  expect(form.date()).toEqual(['06', '10'])
})
