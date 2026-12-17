import { it, expect, beforeEach, vi } from 'vitest'

import { Contract } from 'common/contract'
import { PrivateUser, User } from 'common/user'
import { getDefaultNotificationPreferences } from 'common/user-notification-preferences'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { bulkInsertNotifications } from 'shared/supabase/notifications'
import { getUniqueBettorIds } from 'shared/supabase/contracts'
import { getNewCommentEmail } from '../emails'
import { createCommentOnContractNotification } from './create-new-contract-comment-notif'

vi.mock('shared/supabase/init', () => ({
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/utils', () => ({
  log: Object.assign(vi.fn(), { error: vi.fn() }),
}))
vi.mock('shared/supabase/contracts', () => ({
  getUniqueBettorIds: vi.fn(),
}))
vi.mock('shared/supabase/notifications', () => ({
  bulkInsertNotifications: vi.fn(),
}))
vi.mock('../emails', () => ({
  sendBulkEmails: vi.fn(),
  getNewCommentEmail: vi.fn(),
}))

const map = vi.fn()
const sourceUser = {
  id: 'creator',
  name: 'Creator',
  username: 'creator',
} as User
const contract = {
  id: 'market',
  creatorId: 'creator',
  creatorUsername: 'creator',
  question: 'Question?',
  slug: 'question',
} as Contract

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createSupabaseDirectClient).mockReturnValue({
    map,
  } as unknown as ReturnType<typeof createSupabaseDirectClient>)
  vi.mocked(getUniqueBettorIds).mockResolvedValue(['trader'])
})

const insertedAlerts = () => vi.mocked(bulkInsertNotifications).mock.calls[0][0]

// Mentions are off for now (dev-docs/mentions-composer.md).
it('tells no one about an @name or @traders in a comment', async () => {
  const recipient: PrivateUser & { name: string } = {
    id: 'trader',
    name: 'Trader',
    email: 'trader@example.com',
    blockedUserIds: [],
    blockedByUserIds: [],
    blockedContractIds: [],
    blockedGroupSlugs: [],
    notificationPreferences: {
      ...getDefaultNotificationPreferences(),
      tagged_user: ['browser', 'email'],
      tagged_all_traders: ['browser', 'email'],
    },
  }
  // A bettor who doesn't follow the market.
  map.mockResolvedValueOnce([]).mockResolvedValueOnce([recipient])
  await createCommentOnContractNotification(
    'comment',
    sourceUser,
    '@traders and @trader, look',
    contract,
    {}
  )
  expect(insertedAlerts()).toEqual([])
  expect(getNewCommentEmail).not.toHaveBeenCalled()
})

it('tells a market follower once', async () => {
  const recipient = {
    id: 'trader',
    name: 'Trader',
    blockedUserIds: [],
    blockedByUserIds: [],
    blockedContractIds: [],
    blockedGroupSlugs: [],
    notificationPreferences: {
      ...getDefaultNotificationPreferences(),
      all_comments_on_watched_markets: ['browser'],
    },
  } as unknown as PrivateUser
  map.mockResolvedValueOnce(['trader']).mockResolvedValueOnce([recipient])
  await createCommentOnContractNotification('comment', sourceUser, 'hello', contract, {})
  expect(insertedAlerts()).toHaveLength(1)
})

it('sends a reply in-app and by email once each', async () => {
  const recipient = {
    id: 'trader',
    name: 'Trader',
    email: 'trader@example.com',
    blockedUserIds: [],
    blockedByUserIds: [],
    blockedContractIds: [],
    blockedGroupSlugs: [],
    notificationPreferences: getDefaultNotificationPreferences(),
  } as unknown as PrivateUser
  map.mockResolvedValueOnce(['trader']).mockResolvedValueOnce([recipient])
  await createCommentOnContractNotification('comment', sourceUser, 'hello', contract, {
    trader: {
      repliedToType: 'comment',
      repliedToAnswerText: undefined,
      repliedToAnswerId: undefined,
      bet: undefined,
    },
  })
  expect(insertedAlerts()).toEqual([expect.objectContaining({ userId: 'trader' })])
  expect(getNewCommentEmail).toHaveBeenCalledTimes(1)
})
