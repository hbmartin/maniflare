import { describe, it, expect, beforeEach, vi } from 'vitest'

import { updateNotifSettings } from 'api/update-notif-settings'
import {
  notification_preference,
  notification_preferences,
} from 'common/user-notification-preferences'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { broadcastUpdatedPrivateUser } from 'shared/websockets/helpers'

vi.mock('shared/supabase/init', () => ({
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/websockets/helpers', () => ({
  broadcastUpdatedPrivateUser: vi.fn(),
}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

const auth = { uid: 'trader' } as Parameters<typeof updateNotifSettings>[1]
const request = {} as Parameters<typeof updateNotifSettings>[2]

describeSqlite('update-notif-settings', () => {
  let t: TestDatabase

  const save = (preferences: Partial<notification_preferences> | undefined) =>
    t.insert('private_users', {
      id: 'trader',
      data: preferences ? { notificationPreferences: preferences } : {},
    })
  const saved = () => {
    const row = t.sqlite
      .prepare('select data from private_users where id = ?')
      .get('trader') as { data: string }
    return JSON.parse(row.data).notificationPreferences
  }

  beforeEach(() => {
    vi.clearAllMocks()
    t = testDatabase()
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  })

  it('turns off inherited browser delivery without disabling email', async () => {
    save({ tagged_user: ['browser', 'email'] })
    await updateNotifSettings(
      { type: 'tagged_all_traders', medium: 'browser', enabled: false },
      auth,
      request
    )
    expect(saved()).toEqual({
      tagged_user: ['browser', 'email'],
      tagged_all_traders: ['email'],
    })
    expect(broadcastUpdatedPrivateUser).toHaveBeenCalledWith('trader')
  })

  it('preserves explicitly disabled traders channels when enabling email', async () => {
    save({ tagged_user: ['browser', 'email'], tagged_all_traders: [] })
    await updateNotifSettings(
      { type: 'tagged_all_traders', medium: 'email', enabled: true },
      auth,
      request
    )
    expect(saved().tagged_all_traders).toEqual(['email'])
  })

  it.each<[notification_preference, string[]]>([
    ['tagged_user', ['browser', 'email']],
    ['opt_out_all', ['browser']],
  ])(
    'uses default destinations when %s has no saved value',
    async (type, defaults) => {
      save({})
      await updateNotifSettings(
        { type, medium: 'browser', enabled: true },
        auth,
        request
      )
      expect(saved()[type]).toEqual(defaults)
    }
  )

  it('saves a first preference for a user with none', async () => {
    save(undefined)
    await updateNotifSettings(
      { type: 'tagged_user', medium: 'browser', enabled: true },
      auth,
      request
    )
    expect(saved()).toEqual({ tagged_user: ['browser', 'email'] })
  })
})
