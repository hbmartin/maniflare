import { beforeEach, expect, test, vi } from 'vitest'

import { createMentionSuggestions, type MentionSuggestion } from './mention-suggestions'

const users = vi.hoisted(() => ({
  searchUsers: vi.fn(),
  getDisplayUsers: vi.fn(),
}))
vi.mock('web/lib/api/users', () => users)

const member = (username: string, more = {}) => ({ id: `id-${username}`, username, ...more })
const names = (suggestions: MentionSuggestion[]) => suggestions.map((s) => s.id)

beforeEach(() => {
  vi.clearAllMocks()
  users.searchUsers.mockResolvedValue([])
  users.getDisplayUsers.mockResolvedValue([])
})

test('the creator and commenters come first, then names that start with the letters', async () => {
  users.searchUsers.mockResolvedValue([member('big_al'), member('Alice'), member('carl')])
  // In no particular order: it's the ids' order that counts.
  users.getDisplayUsers.mockResolvedValue([member('sal'), member('zoe'), member('carl')])
  const suggest = createMentionSuggestions({ priorityUserIds: ['id-carl', 'id-zoe', 'id-sal'] })
  // Zoe doesn't match, and Carl is listed once.
  expect(names(await suggest('al'))).toEqual(['sal', 'Alice', 'big_al', 'carl'])
  expect(names(await suggest('AR'))).toEqual(['carl', 'big_al', 'Alice'])
})

test('neither the Member writing nor a Deactivated Member is suggested', async () => {
  users.searchUsers.mockResolvedValue([member('me'), member('meg')])
  users.getDisplayUsers.mockResolvedValue([member('mel', { isDeactivated: true }), member('mean')])
  const suggest = createMentionSuggestions({
    priorityUserIds: ['id-mel', 'id-mean'],
    selfId: 'id-me',
  })
  expect(names(await suggest('me'))).toEqual(['mean', 'meg'])
  // The search leaves out Deactivated Members itself.
  expect(users.searchUsers).toHaveBeenLastCalledWith('me', expect.any(Number), true)
})

test('nothing is suggested once the text is past a username', async () => {
  users.searchUsers.mockResolvedValue([member('alice')])
  const suggest = createMentionSuggestions({ offerTraders: true })
  for (const query of ['alice,', 'alice.', 'é', 'a'.repeat(26)])
    expect(await suggest(query)).toEqual([])
  expect(users.searchUsers).not.toHaveBeenCalled()
})

test('@traders is last, in a list of six, and only where it works', async () => {
  users.searchUsers.mockResolvedValue(['t1', 't2', 't3', 't4', 't5', 't6'].map((n) => member(n)))
  const offered = createMentionSuggestions({ offerTraders: true })
  expect(names(await offered('T'))).toEqual(['t1', 't2', 't3', 't4', 't5', 'traders'])
  expect(names(await offered('tx'))).not.toContain('traders')
  expect(names(await createMentionSuggestions({})('t'))).toEqual([
    't1',
    't2',
    't3',
    't4',
    't5',
    't6',
  ])
})

test('the discussion’s Members load once, and again only if that failed', async () => {
  users.getDisplayUsers.mockRejectedValueOnce(new Error('offline'))
  users.searchUsers.mockResolvedValue([member('alice')])
  const suggest = createMentionSuggestions({ priorityUserIds: ['id-al'] })
  expect(names(await suggest('a'))).toEqual(['alice'])
  users.getDisplayUsers.mockResolvedValue([member('al')])
  expect(names(await suggest('al'))).toEqual(['al', 'alice'])
  await suggest('ali')
  expect(users.getDisplayUsers).toHaveBeenCalledTimes(2)
})
