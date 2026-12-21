// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, test, vi } from 'vitest'

import { useWebsocketUser } from 'client-common/hooks/use-websocket-user'
import type { FullUser } from 'common/api/user-types'
import type { User } from 'common/user'
import { BirthdaySetting } from './club-settings'

// Each save as the server answers it: the birthday it holds, with its revision.
const writes = vi.hoisted(
  () =>
    [] as {
      birthday: string
      resolve: (birthday: string, revision: number) => void
      fail: () => void
    }[]
)
vi.mock('web/lib/api/api', () => ({
  api: (_: string, props: { birthday: string }) =>
    new Promise((resolve, reject) =>
      writes.push({
        birthday: props.birthday,
        resolve: (birthday, birthdayRevision) => resolve({ birthday, birthdayRevision }),
        fail: () => reject(new Error('offline')),
      })
    ),
}))
// Runs in the same tick as a save's answer is taken, before React renders it.
const badges = vi.hoisted(() => ({ refresh: () => {} }))
vi.mock('./club-badges', () => ({ refreshClubBadges: () => badges.refresh() }))
// The profile's broadcasts, as the test sends them.
const live = vi.hoisted(() => ({ onBroadcast: (_: { data: object }) => {} }))
vi.mock('client-common/hooks/use-api-subscription', () => ({
  useApiSubscription: (opts: { onBroadcast: typeof live.onBroadcast }) => {
    live.onBroadcast = opts.onBroadcast
  },
}))

// The saves queue for the page, per Member: each test has its own.
const member = (id: string, birthday: string, birthdayRevision = 1) =>
  ({ id, birthday, birthdayRevision }) as User

function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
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
  return { root, close, date, pick }
}

function open(user: User) {
  const { root, ...form } = mount()
  const show = (u: User) => act(() => root.render(<BirthdaySetting user={u} />))
  show(user)
  return { ...form, show }
}

// Settings over the live profile, as the page has it: opened and closed, and
// the tab hidden and shown (which reads the profile again).
function livePage(id: string, server: User) {
  const page = { settings: true, visible: true }
  const { root, ...form } = mount()
  function Page() {
    const user = useWebsocketUser(id, page.visible, async () => server as FullUser)
    return page.settings && user ? <BirthdaySetting user={user} /> : null
  }
  const set = (change: Partial<typeof page & { server: User }>) => {
    if (change.server) server = change.server
    Object.assign(page, change)
    return act(async () => root.render(<Page key={id} />))
  }
  const broadcast = (birthday: string, birthdayRevision: number) =>
    live.onBroadcast({ data: { user: { id, birthday, birthdayRevision } } })
  return { ...form, set, broadcast }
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
  await act(async () => writes[0].resolve('04-05', 2))
  // The live profile catches up.
  again.show(member('mary', '04-05', 2))
  expect(again.date()).toEqual(['04', '05'])
  again.pick('day', '07')
  await act(async () => {})
  expect(writes.map((w) => w.birthday)).toEqual(['04-05', '04-07'])
  await act(async () => writes[1].resolve('04-07', 3))
})

test('a save that lands before the profile has it still shows, and the next change builds on it', async () => {
  writes.length = 0
  const first = open(member('nora', '03-05'))
  first.pick('month', '04')
  await act(async () => {})
  first.close()
  const again = open(member('nora', '03-05'))
  // The save lands; the live profile still says March 5.
  await act(async () => writes[0].resolve('04-05', 2))
  expect(again.date()).toEqual(['04', '05'])
  again.pick('day', '07')
  await act(async () => {})
  expect(writes.map((w) => w.birthday)).toEqual(['04-05', '04-07'])
  await act(async () => writes[1].resolve('04-07', 3))
})

test('once the profile has the saved birthday, its later changes show', async () => {
  writes.length = 0
  const first = open(member('otto', '03-05'))
  first.pick('month', '04')
  await act(async () => {})
  first.close()
  const again = open(member('otto', '03-05'))
  await act(async () => writes[0].resolve('04-05', 2))
  expect(again.date()).toEqual(['04', '05'])
  again.show(member('otto', '04-05', 2))
  // Changed in another tab.
  again.show(member('otto', '06-10', 3))
  expect(again.date()).toEqual(['06', '10'])
})

test('an untouched form follows the profile as it changes', () => {
  const form = open(member('frank', '03-05'))
  form.show(member('frank', '06-10'))
  expect(form.date()).toEqual(['06', '10'])
})

test('a save answered late doesn’t undo a newer birthday the profile has', async () => {
  writes.length = 0
  const page = livePage('zoe', member('zoe', '03-05', 1))
  await page.set({})
  page.pick('month', '04')
  await act(async () => {})
  // Settings closed, and the answer is slow. Another tab saves June 10. Its
  // broadcast is missed, and coming back to this tab reads it.
  await page.set({ settings: false, visible: false })
  await page.set({ visible: true, server: member('zoe', '06-10', 3) })
  await act(async () => writes[0].resolve('04-05', 2))
  await page.set({ settings: true })
  expect(page.date()).toEqual(['06', '10'])
  page.pick('day', '11')
  await act(async () => {})
  expect(writes.map((w) => w.birthday)).toEqual(['04-05', '06-11'])
})

test('a newer birthday shows though the saved one never rendered', async () => {
  writes.length = 0
  const page = livePage('yann', member('yann', '03-05', 1))
  await page.set({})
  page.pick('month', '04')
  await act(async () => {})
  await page.set({ settings: false })
  await page.set({ settings: true })
  expect(page.date()).toEqual(['04', '05'])
  // The save's answer and a newer birthday's broadcast, in one render.
  badges.refresh = () => page.broadcast('06-10', 3)
  onTestFinished(() => void (badges.refresh = () => {}))
  await act(async () => writes[0].resolve('04-05', 2))
  expect(page.date()).toEqual(['06', '10'])
})

test('broadcasts out of order leave the newest birthday', async () => {
  const page = livePage('xena', member('xena', '03-05', 1))
  await page.set({})
  await act(async () => page.broadcast('06-10', 3))
  await act(async () => page.broadcast('04-05', 2))
  expect(page.date()).toEqual(['06', '10'])
})

test('a form left open after its save follows a newer birthday, and builds on it', async () => {
  writes.length = 0
  const page = livePage('will', member('will', '03-05', 1))
  await page.set({})
  page.pick('month', '04')
  await act(async () => {})
  await act(async () => writes[0].resolve('04-05', 2))
  expect(page.date()).toEqual(['04', '05'])
  // Another tab saves June 10, with Settings open here throughout.
  await act(async () => page.broadcast('06-10', 3))
  expect(page.date()).toEqual(['06', '10'])
  page.pick('day', '11')
  await act(async () => {})
  expect(writes.map((w) => w.birthday)).toEqual(['04-05', '06-11'])
})

test('a save landing leaves a newer change being made, and a failed one stays to try again', async () => {
  writes.length = 0
  const page = livePage('vera', member('vera', '03-05', 1))
  await page.set({})
  page.pick('month', '04')
  await act(async () => {})
  // Being cleared: no day yet, so not saved.
  page.pick('day', '')
  await act(async () => writes[0].resolve('04-05', 2))
  expect(page.date()).toEqual(['04', ''])
  page.pick('day', '09')
  await act(async () => {})
  await act(async () => writes[1].fail())
  expect(page.date()).toEqual(['04', '09'])
})
