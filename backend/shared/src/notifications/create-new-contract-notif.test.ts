import { it, expect, beforeEach, vi } from 'vitest'

import { Contract } from 'common/contract'
import { User } from 'common/user'
import {
  getDefaultNotificationPreferences,
  type notification_preferences,
} from 'common/user-notification-preferences'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { bulkInsertNotifications } from 'shared/supabase/notifications'
import { getNewFollowedMarketEmail } from '../emails'
import {
  createMentionInRulesNotification,
  createNewContractNotification,
} from './create-new-contract-notif'

vi.mock('shared/supabase/init', () => ({
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/supabase/notifications', () => ({
  bulkInsertNotifications: vi.fn(),
}))
vi.mock('../emails', () => ({
  sendBulkEmails: vi.fn(),
  getNewFollowedMarketEmail: vi.fn(),
}))

const creator = { id: 'creator', name: 'creator', username: 'creator' } as User
const market = {
  id: 'market',
  creatorId: 'creator',
  creatorUsername: 'creator',
  question: 'Question?',
  description: 'Ask @bob',
  slug: 'question',
  visibility: 'public',
} as Contract

type Recipient = {
  follows?: boolean
  preferences?: Partial<notification_preferences>
  blockedUserIds?: string[]
}

const row = (id: string, { follows, preferences, blockedUserIds = [] }: Recipient) => ({
  id,
  name: id,
  follows: follows ? 1 : 0,
  data: {
    id,
    email: `${id}@example.com`,
    blockedUserIds,
    blockedByUserIds: [],
    notificationPreferences: { ...getDefaultNotificationPreferences(), ...preferences },
  },
})

const readRecipients = (recipients: Record<string, Recipient>) =>
  vi.mocked(createSupabaseDirectClient).mockReturnValue({
    map: async (_query: string, _values: unknown[], convert: (row: unknown) => unknown) =>
      Object.entries(recipients).map(([id, recipient]) => convert(row(id, recipient))),
  } as unknown as ReturnType<typeof createSupabaseDirectClient>)

const notices = () =>
  vi.mocked(bulkInsertNotifications).mock.calls[0][0].map((n) => [n.userId, n.reason])

beforeEach(() => vi.clearAllMocks())

it('tells mentioned Members who follow no one, and followers of the market', async () => {
  readRecipients({ bob: {}, fay: { follows: true } })
  await createNewContractNotification(creator, market, 'key', ['bob'])
  expect(notices()).toEqual([
    ['bob', 'tagged_user'],
    ['fay', 'contract_from_followed_user'],
  ])
})

it('tells a mentioned follower once, of the mention, and still emails them', async () => {
  readRecipients({
    bob: { follows: true, preferences: { contract_from_followed_user: ['browser', 'email'] } },
  })
  await createNewContractNotification(creator, market, 'key', ['bob'])
  expect(notices()).toEqual([['bob', 'tagged_user']])
  expect(getNewFollowedMarketEmail).toHaveBeenCalledTimes(1)
})

it('marks which mentions the Inbox also lists as new markets from followed Members', async () => {
  readRecipients({
    bob: { follows: true },
    dan: { follows: true, preferences: { contract_from_followed_user: ['email'] } },
    fay: {},
  })
  await createNewContractNotification(creator, market, 'key', ['bob', 'dan', 'fay'])
  const [sent] = vi.mocked(bulkInsertNotifications).mock.calls[0]
  expect(sent.map((n) => [n.userId, n.reason, n.data])).toEqual([
    ['bob', 'tagged_user', { isNewFromFollowedUser: true }],
    ['dan', 'tagged_user', undefined],
    ['fay', 'tagged_user', undefined],
  ])
})

it('tells a mentioned follower with mentions off of the market', async () => {
  readRecipients({ bob: { follows: true, preferences: { tagged_user: [] } } })
  await createNewContractNotification(creator, market, 'key', ['bob'])
  expect(notices()).toEqual([['bob', 'contract_from_followed_user']])
})

it('sends no email for a mention alone', async () => {
  readRecipients({ bob: { preferences: { tagged_user: ['browser', 'email'] } } })
  await createNewContractNotification(creator, market, 'key', ['bob'])
  expect(notices()).toEqual([['bob', 'tagged_user']])
  expect(getNewFollowedMarketEmail).not.toHaveBeenCalled()
})

it('tells only mentioned Members of an unlisted market, and never its creator or who blocked them', async () => {
  readRecipients({
    creator: {},
    bob: {},
    carol: { blockedUserIds: ['creator'] },
    fay: { follows: true },
  })
  const unlisted = { ...market, visibility: 'unlisted' } as Contract
  await createNewContractNotification(creator, unlisted, 'key', ['creator', 'bob', 'carol'])
  expect(notices()).toEqual([['bob', 'tagged_user']])
})

it("sends an edit's new mentions from the editor, under their own id", async () => {
  readRecipients({ bob: {}, mod: {}, dan: { preferences: { tagged_user: [] } } })
  const mod = { id: 'mod', name: 'mod', username: 'mod' } as User
  await createMentionInRulesNotification(mod, market, ['bob', 'mod', 'dan'])
  expect(notices()).toEqual([['bob', 'tagged_user']])
  const [notice] = vi.mocked(bulkInsertNotifications).mock.calls[0][0]
  expect(notice).toMatchObject({ sourceUserUsername: 'mod', sourceText: 'Ask @bob' })
  expect(notice.id).not.toContain('market')
})
