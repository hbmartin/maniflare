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
import { getUniqueBettorIds, getUniqueVoterIds } from 'shared/supabase/contracts'
import { getNewCommentEmail } from '../emails'
import {
  createCommentOnContractNotification,
  createMentionInCommentNotification,
} from './create-new-contract-comment-notif'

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
const noMentions = { memberIds: [], traders: false }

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
  mentions: { memberIds?: string[]; by?: User; blockedUserIds?: string[] } = {}
) => {
  const { memberIds = [], by = sourceUser, blockedUserIds = [] } = mentions
  // This trader does not follow the market; a mention still reaches them.
  map.mockResolvedValueOnce([]).mockResolvedValueOnce([trader(direct, traders, blockedUserIds)])
  await createCommentOnContractNotification(
    'comment',
    by,
    '@traders',
    contract,
    {},
    { memberIds, traders: true }
  )
}

const trader = (
  direct: notification_destination_types[],
  traders: notification_destination_types[],
  blockedUserIds: string[] = []
): PrivateUser & { name: string } => ({
  id: 'trader',
  name: 'Trader',
  email: 'trader@example.com',
  blockedUserIds,
  blockedByUserIds: [],
  blockedContractIds: [],
  blockedGroupSlugs: [],
  notificationPreferences: {
    ...getDefaultNotificationPreferences(),
    tagged_user: direct,
    tagged_all_traders: traders,
  },
})

it('delivers @traders alerts independently of disabled direct tags', async () => {
  await notify([], ['browser'])
  const notifications = insertedAlerts()
  expect(notifications).toHaveLength(1)
  expect(getNotificationPreference(notifications[0].reason)).toBe('tagged_all_traders')
})

it('does not send @traders alerts when only direct tags are enabled', async () => {
  await notify(['browser'], [])
  expect(insertedAlerts()).toEqual([])
})

it('delivers @traders to those who voted in a poll', async () => {
  vi.mocked(getUniqueBettorIds).mockResolvedValue([])
  vi.mocked(getUniqueVoterIds).mockResolvedValue(['trader'])
  await notify([], ['browser'])
  expect(insertedAlerts()).toEqual([expect.objectContaining({ reason: 'tagged_all_traders' })])
})

it('ignores @traders from a Member who is neither the creator nor a Mod or Admin', async () => {
  const other = { id: 'other', name: 'Other', username: 'other' } as User
  await notify(['browser'], ['browser'], { by: other })
  expect(insertedAlerts()).toEqual([])
})

it('accepts @traders from a Mod', async () => {
  const mod = { id: 'mod', name: 'Mod', username: 'mod', role: 'mod' } as User
  await notify([], ['browser'], { by: mod })
  expect(insertedAlerts()).toHaveLength(1)
})

it('tells no one who blocked the commenter', async () => {
  await notify(['browser'], ['browser'], { memberIds: ['trader'], blockedUserIds: ['creator'] })
  expect(insertedAlerts()).toEqual([])
})

it("sends an edit's new mentions to those Members only", async () => {
  // Someone who follows the market, bet in it and has every notice on.
  const follower = { ...trader(['browser'], ['browser']), id: 'follower', name: 'Follower' }
  vi.mocked(getUniqueBettorIds).mockResolvedValue(['follower'])
  map.mockResolvedValueOnce(['follower']).mockResolvedValueOnce([trader(['browser'], []), follower])
  await createMentionInCommentNotification('comment', sourceUser, '@trader', contract, {
    memberIds: ['trader'],
    traders: false,
  })
  expect(insertedAlerts()).toEqual([
    expect.objectContaining({ userId: 'trader', reason: 'tagged_user' }),
  ])
})

it('sends nothing for an edit that adds no mention', async () => {
  await createMentionInCommentNotification('comment', sourceUser, 'hello', contract, noMentions)
  expect(map).not.toHaveBeenCalled()
  expect(bulkInsertNotifications).not.toHaveBeenCalled()
})

it('keeps explicit user tags on the direct-tag preference', async () => {
  await notify(['browser'], [], { memberIds: ['trader'] })
  expect(insertedAlerts()).toEqual([expect.objectContaining({ reason: 'tagged_user' })])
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
    noMentions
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
    noMentions
  )
  expect(insertedAlerts()).toEqual([expect.objectContaining({ userId: 'trader' })])
  expect(getNewCommentEmail).toHaveBeenCalledTimes(1)
})
