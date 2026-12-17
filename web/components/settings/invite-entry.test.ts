import { describe, expect, it } from 'vitest'

import { DEFAULT_INVITATION_SETTINGS, type Invitation } from 'common/invitation'
import { inviteEntry } from './invite-entry'

const mine = (policy: 'admins' | 'users' | 'approval', invitations: Invitation[] = []) => ({
  settings: { ...DEFAULT_INVITATION_SETTINGS, policy },
  invitations,
  nominations: [],
})

describe('Settings invite entry', () => {
  it('follows the Invitation policy', () => {
    expect(inviteEntry({}, mine('users'))).toBe('invite')
    expect(inviteEntry({}, mine('approval'))).toBe('nominate')
    expect(inviteEntry({}, mine('admins'))).toBeNull()
    // Admins and Mods invite under every policy.
    expect(inviteEntry({ role: 'admin' }, mine('admins'))).toBe('invite')
    expect(inviteEntry({ role: 'mod' }, mine('approval'))).toBe('invite')
  })

  it('still links to a pending Invitation when the Member can no longer invite', () => {
    const pending = { id: 'i', email: 'a@example.com', createdTime: 1 } as Invitation
    expect(inviteEntry({}, mine('admins', [pending]))).toBe('pending')
  })
})
