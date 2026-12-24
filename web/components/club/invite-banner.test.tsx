// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { onTestFinished, test } from 'vitest'

import { ShowInvitesProvider } from 'web/hooks/use-show-invites'
import { InviteBanner } from './invite-banner'

function render(showInvites: boolean) {
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => root.unmount())
    host.remove()
  })
  act(() =>
    root.render(
      <ShowInvitesProvider value={showInvites}>
        <InviteBanner />
      </ShowInvitesProvider>
    )
  )
  return host
}

test('links a Member who may invite to the Invitations page', () => {
  const banner = render(true).querySelector('aside[aria-label="Invite"]')
  assert.ok(banner, 'the banner shows')
  const links = [...banner.querySelectorAll('a')].map((a) => [
    a.textContent,
    a.getAttribute('href'),
  ])
  assert.deepEqual(links, [['Invite', '/me/invitations']])
})

test('shows nothing to a Member who may not invite', () => {
  assert.equal(render(false).innerHTML, '')
})
