// @vitest-environment happy-dom
import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test, vi } from 'vitest'

import { DEFAULT_AVATAR_URL } from 'common/user'
import { Avatar, avatarInitials, avatarPastel } from './avatar'

vi.mock('next/router', () => ({ default: { push: vi.fn() } }))
vi.mock('next/image', () => ({
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  default: (props: { src: string; alt: string }) => <img src={props.src} alt={props.alt} />,
}))

function render(element: React.ReactElement) {
  const host = document.createElement('div')
  act(() => createRoot(host).render(element))
  return host
}

test('initials come from the first two words of a name', () => {
  assert.equal(avatarInitials('Ada Lovelace'), 'AL')
  assert.equal(avatarInitials('ada'), 'A')
  assert.equal(avatarInitials('  grace  brewster murray '), 'GB')
  assert.equal(avatarInitials('Émile Zola'), 'ÉZ')
  assert.equal(avatarInitials(''), '?')
})

test('a Member keeps one pastel, and Members spread across them', () => {
  assert.equal(avatarPastel('user-1'), avatarPastel('user-1'))
  const pastels = new Set(Array.from({ length: 40 }, (_, i) => avatarPastel('member-' + i)))
  assert.ok(pastels.size >= 6, 'ids spread over the pastels')
  for (const pastel of pastels) assert.doesNotMatch(pastel, /purple|violet|fuchsia/)
})

test('shows pastel initials until the Member adds a photo', () => {
  const initials = render(
    <Avatar username="ada" name="Ada Lovelace" userId="u1" avatarUrl={DEFAULT_AVATAR_URL} />
  )
  const face = initials.querySelector('[role="img"]')!
  assert.equal(face.textContent, 'AL')
  assert.equal(face.getAttribute('aria-label'), 'ada avatar')
  assert.ok(face.className.includes(avatarPastel('u1').split(' ')[0]))
  assert.equal(initials.querySelector('img'), null)

  const photo = render(<Avatar username="ada" avatarUrl="https://example.com/ada.png" />)
  assert.equal(photo.querySelector('img')?.getAttribute('src'), 'https://example.com/ada.png')

  // Animated pictures aren't shown; neither is a silhouette when nothing is known.
  const gif = render(<Avatar username="ada" avatarUrl="https://example.com/ada.gif" />)
  assert.equal(gif.querySelector('[role="img"]')?.textContent, 'A')
  const unknown = render(<Avatar />).querySelector('[role="img"]')!
  assert.equal(unknown.textContent, '?')
  assert.equal(unknown.getAttribute('aria-label'), 'Unknown member avatar')
})
