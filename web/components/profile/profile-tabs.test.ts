import { describe, expect, it } from 'vitest'

import { isMovedProfileTab, profileQuery, profileTabTarget, sendManaPath } from './profile-tabs'

describe('profile tabs', () => {
  it('reads ?tab= in any case, and older names for the tabs that stayed', () => {
    expect(profileTabTarget(undefined, false)).toEqual({ tab: undefined })
    expect(profileTabTarget('Bets', false)).toEqual({ tab: 'bets' })
    expect(profileTabTarget(' ACHIEVEMENTS ', true)).toEqual({ tab: 'achievements' })
    expect(profileTabTarget('trades', false)).toEqual({ tab: 'bets' })
    expect(profileTabTarget('Questions', true)).toEqual({ tab: 'markets' })
  })

  it("sends a Member's own moved tabs to their pages, and anyone else's to the first tab", () => {
    expect(profileTabTarget('summary', true)).toEqual({ path: '/me/bets' })
    expect(profileTabTarget('balance-changes', true)).toEqual({ path: '/me/bets?tab=history' })
    expect(profileTabTarget('payments', true)).toEqual({ path: '/send-mana' })
    expect(profileTabTarget('Account Settings', true)).toEqual({ path: '/settings' })
    expect(profileTabTarget('edit profile', true)).toEqual({ path: '/settings' })
    expect(profileTabTarget('account', false)).toEqual({ tab: undefined })
    expect(isMovedProfileTab('Summary')).toBe(true)
    expect(isMovedProfileTab('bets')).toBe(false)
  })

  it('opens Send mana, filled in, from an old Receive mana QR code', () => {
    expect(sendManaPath('ann', { username: 'ann', tab: 'payments', a: '25', msg: 'For tea' })).toBe(
      '/send-mana?to=ann&a=25&msg=For+tea'
    )
    expect(sendManaPath('ann', { tab: 'payments' })).toBe('/send-mana?to=ann')
  })

  it('leaves values it does not know, such as block, to the page', () => {
    expect(profileTabTarget('block', false)).toEqual({ keep: true })
    expect(isMovedProfileTab('block')).toBe(false)
  })

  it('keeps the rest of the query, not Next’s own keys', () => {
    expect(
      profileQuery({ username: 'u', tab: 'trades', b: '100%', __nextDataReq: '1' }, 'bets')
    ).toBe('?b=100%25&tab=bets')
    expect(profileQuery({ tab: 'summary', x: ['1', '2'] }, undefined)).toBe('?x=1&x=2')
    expect(profileQuery({}, undefined)).toBe('')
  })
})
