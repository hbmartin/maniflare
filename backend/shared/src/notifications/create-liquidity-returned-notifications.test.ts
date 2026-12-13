import { it, expect, vi } from 'vitest'

import { Contract } from 'common/contract'
import { LiquidityProvision } from 'common/liquidity-provision'
import { PrivateUser } from 'common/user'
import { getDefaultNotificationPreferences } from 'common/user-notification-preferences'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { insertNotificationToSupabase } from 'shared/supabase/notifications'
import { getPrivateUser } from 'shared/utils'
import { createLiquidityReturnedNotifications } from './create-liquidity-returned-notifications'

vi.mock('shared/supabase/init', () => ({
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/supabase/notifications', () => ({
  insertNotificationToSupabase: vi.fn(),
}))
vi.mock('shared/utils', () => ({ getPrivateUser: vi.fn() }))

it("records only opted-in other providers receiving at least one unit, with the market's token", async () => {
  const privateUser = {
    id: 'provider',
    notificationPreferences: getDefaultNotificationPreferences(),
  } as PrivateUser
  vi.mocked(getPrivateUser).mockImplementation(async (id) => {
    if (id === 'missing') return null
    return {
      ...privateUser,
      id,
      notificationPreferences: {
        ...privateUser.notificationPreferences,
        liquidity_returned: id === 'opted-out' ? [] : ['browser'],
      },
    }
  })
  const returned = [
    'caller',
    'below-threshold',
    'exact-threshold',
    'above-threshold',
    'opted-out',
    'missing',
  ].map(
    (userId): LiquidityProvision => ({
      id: userId,
      userId,
      contractId: 'market',
      createdTime: 0,
      amount:
        userId === 'below-threshold'
          ? -0.99
          : userId === 'exact-threshold'
          ? -1
          : -2,
      withdrawnBy: 'caller',
    })
  )
  await createLiquidityReturnedNotifications(
    {
      id: 'market',
      token: 'MANA',
      slug: 'market',
      question: 'Test market',
    } as Contract,
    { id: 'caller', name: 'Caller', username: 'caller', avatarUrl: '' },
    returned
  )
  expect(createSupabaseDirectClient).toHaveBeenCalledTimes(1)
  expect(vi.mocked(getPrivateUser).mock.calls.map(([id]) => id)).toEqual([
    'exact-threshold',
    'above-threshold',
    'opted-out',
    'missing',
  ])
  expect(insertNotificationToSupabase).toHaveBeenCalledTimes(2)
  for (const [index, amount] of ['1', '2'].entries()) {
    expect(
      vi.mocked(insertNotificationToSupabase).mock.calls[index][0]
    ).toMatchObject({
      id: `liquidity-returned-${
        index === 0 ? 'exact-threshold' : 'above-threshold'
      }`,
      userId: index === 0 ? 'exact-threshold' : 'above-threshold',
      reason: 'liquidity_returned',
      sourceId: 'caller',
      sourceContractId: 'market',
      sourceText: amount,
      data: { token: 'MANA' },
    })
  }
})
