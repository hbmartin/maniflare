import { describe, it, expect } from 'vitest'

import { INVITATION_POLICIES, inviteModeFor } from './invitation'

describe('inviteModeFor', () => {
  it('lets Admins invite with any amount and role under every policy', () => {
    for (const policy of INVITATION_POLICIES)
      expect(inviteModeFor('admin', policy)).toBe('admin')
  })

  it('lets Mods invite directly under every policy', () => {
    for (const policy of INVITATION_POLICIES)
      expect(inviteModeFor('mod', policy)).toBe('direct')
  })

  it('follows the policy for Users', () => {
    expect(inviteModeFor(null, 'admins')).toBeNull()
    expect(inviteModeFor(undefined, 'users')).toBe('direct')
    expect(inviteModeFor(null, 'approval')).toBe('nominate')
  })
})
