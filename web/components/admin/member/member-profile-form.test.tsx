// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { MemberProfileForm } from './member-profile-form'
import type { MemberInfo } from './member-details'

const { api } = vi.hoisted(() => ({ api: vi.fn() }))
vi.mock('web/lib/api/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('web/lib/api/api')>()),
  api,
}))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const user = {
  id: 'ada',
  username: 'ada',
  avatarUrl: '/avatar.png',
  bio: 'First bio',
  website: '',
  twitterHandle: '',
}
const info = (fields: Partial<typeof user>) => ({ user: { ...user, ...fields } }) as MemberInfo

let root: Root | undefined
let host: HTMLElement
beforeEach(() => {
  api.mockReset()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root?.unmount())
  root = undefined
})

const field = (label: string) =>
  [...host.querySelectorAll('label')].find((l) => l.textContent === label)?.control as
    | HTMLInputElement
    | HTMLTextAreaElement

function type(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!
  act(() => {
    setter.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('saves only what the Admin edited, never an older copy of the rest', async () => {
  const onChange = vi.fn(async () => {})
  const render = (current: MemberInfo) =>
    act(() => root!.render(<MemberProfileForm info={current} onChange={onChange} />))
  render(info({}))
  type(field('Website'), 'ada.dev')

  // The Member changes their bio, and the page reads the record again.
  render(info({ bio: 'Moved to @lovelace' }))
  expect(field('Bio').value).toBe('Moved to @lovelace')
  expect(field('Website').value).toBe('ada.dev')

  api.mockResolvedValue({ ...user, bio: 'Moved to @lovelace', website: 'ada.dev' })
  await act(async () => host.querySelector('form')!.requestSubmit())
  expect(api).toHaveBeenCalledWith('me/update', { userId: 'ada', website: 'ada.dev' })
  expect(host.textContent).toContain('Profile updated.')
  expect(onChange).toHaveBeenCalledTimes(1)
})

test('a failed save says so, and reads nothing again', async () => {
  const onChange = vi.fn(async () => {})
  act(() => root!.render(<MemberProfileForm info={info({})} onChange={onChange} />))
  type(field('Website'), 'ada.dev')
  api.mockRejectedValue(new Error('That username is taken.'))
  await act(async () => host.querySelector('form')!.requestSubmit())
  expect(host.querySelector('[role="alert"]')?.textContent).toBe('That username is taken.')
  expect(onChange).not.toHaveBeenCalled()
})
