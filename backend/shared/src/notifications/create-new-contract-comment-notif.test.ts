import { it, expect, beforeEach, vi } from 'vitest'

import { Contract } from 'common/contract'
import { PrivateUser, User } from 'common/user'
import {
  getDefaultNotificationPreferences,
  getNotificationPreference,
  notification_destination_types,
} from 'common/user-notification-preferences'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { bulkInsertNotifications } from 'shared/supabase/notifications'
import {
  getUniqueBettorIds,
  getUniqueVoterIds,
} from 'shared/supabase/contracts'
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
  getUniqueVoterIds: vi.fn(),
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
const tradersTag = 'X3z4hxRXipWvGoFhxlDOVxmP5vL2'

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createSupabaseDirectClient).mockReturnValue({
    map,
  } as unknown as ReturnType<typeof createSupabaseDirectClient>)
  vi.mocked(getUniqueBettorIds).mockResolvedValue(['trader'])
  vi.mocked(getUniqueVoterIds).mockResolvedValue([])
})

const insertedAlerts = () => vi.mocked(bulkInsertNotifications).mock.calls[0][0]

const notify = async (
  direct: notification_destination_types[],
  traders: notification_destination_types[],
  taggedUsers = [tradersTag]
) => {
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
      tagged_user: direct,
      tagged_all_traders: traders,
    },
  }
  // This trader does not follow the market; tagging still reaches them.
  map.mockResolvedValueOnce([]).mockResolvedValueOnce([recipient])
  await createCommentOnContractNotification(
    'comment',
    sourceUser,
    '@traders',
    contract,
    {},
    taggedUsers
  )
}

it('delivers @traders alerts independently of disabled direct tags', async () => {
  await notify([], ['browser'])
  const notifications = insertedAlerts()
  expect(notifications).toHaveLength(1)
  expect(getNotificationPreference(notifications[0].reason)).toBe(
    'tagged_all_traders'
  )
})

it('does not send @traders alerts when only direct tags are enabled', async () => {
  await notify(['browser'], [])
  expect(insertedAlerts()).toEqual([])
})

it('keeps explicit user tags on the direct-tag preference', async () => {
  await notify(['browser'], [], [tradersTag, 'trader'])
  expect(insertedAlerts()).toEqual([
    expect.objectContaining({ reason: 'tagged_user' }),
  ])
})

it('uses the traders preference for email unsubscribe links', async () => {
  await notify([], ['email'])
  expect(getNewCommentEmail).toHaveBeenCalledWith(
    'tagged_all_traders',
    expect.anything(),
    'Trader',
    sourceUser,
    contract,
    '@traders',
    'comment',
    undefined
  )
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
  await createCommentOnContractNotification(
    'comment',
    sourceUser,
    'hello',
    contract,
    {},
    []
  )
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
  await createCommentOnContractNotification(
    'comment',
    sourceUser,
    'hello',
    contract,
    {
      trader: {
        repliedToType: 'comment',
        repliedToAnswerText: undefined,
        repliedToAnswerId: undefined,
        bet: undefined,
      },
    },
    []
  )
  expect(insertedAlerts()).toEqual([
    expect.objectContaining({ userId: 'trader' }),
  ])
  expect(getNewCommentEmail).toHaveBeenCalledTimes(1)
})
