// Runs the real comment creation and continuation against a fake client.
jest.mock('./utils', () => ({
  LOCAL_ONLY: true,
  log: Object.assign(jest.fn(), { warn: jest.fn(), error: jest.fn() }),
  getUser: jest.fn(),
  getContract: jest.fn(),
  sanitizeJsonContent: (content: unknown) => content,
}))
jest.mock('./supabase/init', () => ({ createSupabaseDirectClient: jest.fn() }))
jest.mock('./supabase/utils', () => ({ updateData: jest.fn() }))
jest.mock('./websockets/helpers', () => ({ broadcastNewComment: jest.fn() }))
jest.mock('./tiptap', () => ({ anythingToRichText: jest.fn() }))
jest.mock('./txn/transfer', () => ({ transfer: jest.fn() }))
jest.mock('api/helpers/rate-limit', () => ({
  onlyUsersWhoCanPerformAction: (_action: string, handler: unknown) => handler,
}))
jest.mock('api/on-create-comment-on-contract', () => ({
  onCreateCommentOnContract: jest.fn(),
}))

import {
  createComment,
  createCommentOnContractInternal,
} from 'api/create-comment'
import { API } from 'common/api/schema'
import { AuthedUser } from 'api/helpers/endpoint'
import { onCreateCommentOnContract } from 'api/on-create-comment-on-contract'
import { Contract } from 'common/contract'
import { FLAT_COMMENT_FEE } from 'common/fees'
import { User } from 'common/user'
import {
  createSupabaseDirectClient,
  SupabaseTransaction,
} from './supabase/init'
import { updateData } from './supabase/utils'
import { transfer } from './txn/transfer'
import { getContract, getUser } from './utils'
import { broadcastNewComment } from './websockets/helpers'

const creator = {
  id: 'author',
  name: 'Author',
  username: 'author',
  avatarUrl: '',
  createdTime: 0,
} as User
const contract = {
  id: 'market',
  creatorId: 'author',
  token: 'MANA',
  slug: 'market',
  question: 'Will it rain?',
  visibility: 'public',
  mechanism: 'cpmm-1',
  prob: 0.4,
} as unknown as Contract
const auth = {
  uid: 'author',
  creds: { kind: 'session' },
} as unknown as AuthedUser
const content = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }],
}
let pg: {
  none: jest.Mock
  oneOrNone: jest.Mock
  map: jest.Mock
  one?: jest.Mock
}
let tx: { none: jest.Mock; oneOrNone: jest.Mock; one: jest.Mock }

beforeEach(() => {
  jest.clearAllMocks()
  pg = {
    none: jest.fn().mockResolvedValue(undefined),
    // The commenter's largest position.
    oneOrNone: jest
      .fn()
      .mockResolvedValue({ answer_id: null, outcome: 'YES', shares: 10 }),
    // No recent commentable bet.
    map: jest.fn().mockResolvedValue([]),
  }
  tx = {
    none: jest.fn().mockResolvedValue(undefined),
    oneOrNone: jest.fn(),
    one: jest.fn(),
  }
  jest
    .mocked(createSupabaseDirectClient)
    .mockReturnValue(
      pg as unknown as ReturnType<typeof createSupabaseDirectClient>
    )
  jest.mocked(getUser).mockResolvedValue(creator)
  jest.mocked(getContract).mockResolvedValue(contract)
})

test("in a caller's transaction, the comment is read, written and announced through it", async () => {
  const {
    result,
    announce,
    continue: next,
  } = await createCommentOnContractInternal(
    'market',
    auth,
    { content, id: 'c1' },
    tx as unknown as SupabaseTransaction
  )
  // Validation reads use the transaction's connection, not another one.
  expect(getUser).toHaveBeenCalledWith('author', tx)
  expect(getContract).toHaveBeenCalledWith(tx, 'market')
  expect(tx.none).toHaveBeenCalledWith(
    expect.stringContaining('insert into contract_comments'),
    expect.arrayContaining(['market', 'c1'])
  )
  expect(pg.none).not.toHaveBeenCalled()
  // Not announced until the caller says its transaction has committed.
  expect(broadcastNewComment).not.toHaveBeenCalled()
  expect(result).toMatchObject({ id: 'c1' })

  announce()
  expect(broadcastNewComment).toHaveBeenCalledTimes(1)
  // The continuation does not announce it twice.
  await next()
  expect(broadcastNewComment).toHaveBeenCalledTimes(1)
})

test('the continuation announces a comment its caller did not', async () => {
  const { continue: next } = await createCommentOnContractInternal(
    'market',
    auth,
    { content, id: 'c1' },
    tx as unknown as SupabaseTransaction
  )
  await next()
  expect(broadcastNewComment).toHaveBeenCalledTimes(1)
})

test('the continuation merges only its own fields, so later edits and moderation stand', async () => {
  const { continue: next } = await createCommentOnContractInternal(
    'market',
    auth,
    { content, id: 'c1' },
    tx as unknown as SupabaseTransaction
  )
  await next()
  expect(updateData).toHaveBeenCalledTimes(1)
  const [client, table, idField, patch] = jest.mocked(updateData).mock.calls[0]
  // A fresh client: the caller's transaction has ended by now.
  expect([client, table, idField]).toEqual([
    pg,
    'contract_comments',
    'comment_id',
  ])
  expect(patch).toMatchObject({
    comment_id: 'c1',
    commentorPositionShares: 10,
    commentorPositionOutcome: 'YES',
    commentorPositionProb: 0.4,
  })
  for (const field of ['content', 'deleted', 'hidden', 'editedTime', 'userId'])
    expect(patch).not.toHaveProperty(field)
  // Notifications still see the whole comment.
  expect(
    jest.mocked(onCreateCommentOnContract).mock.calls[0][0].comment
  ).toMatchObject({
    id: 'c1',
    content,
    commentorPositionShares: 10,
  })
})

test('without a transaction, the comment is written and announced at once', async () => {
  const { continue: next } = await createCommentOnContractInternal(
    'market',
    auth,
    { content }
  )
  expect(getContract).toHaveBeenCalledWith(pg, 'market')
  expect(pg.none).toHaveBeenCalledWith(
    expect.stringContaining('insert into contract_comments'),
    expect.anything()
  )
  expect(broadcastNewComment).toHaveBeenCalledTimes(1)
  await next()
  expect(broadcastNewComment).toHaveBeenCalledTimes(1)
})

// The market's comment endpoint.
const comment = (props: Record<string, unknown>) =>
  createComment(
    API.comment.props.parse({ contractId: 'market', ...props }),
    auth,
    {} as never
  ) as Promise<{
    result: { id: string; content: unknown }
    continue: () => Promise<void>
  }>
const storedComment = () =>
  pg.none.mock.calls.find(([sql]) =>
    /insert into contract_comments/.test(sql)
  )![1][2]

test('a comment made with an API key pays the flat fee to the bank, once, after it is announced', async () => {
  const { continue: next } = await createCommentOnContractInternal(
    'market',
    { ...auth, creds: { kind: 'key' } } as unknown as AuthedUser,
    { content, id: 'c1' },
    tx as unknown as SupabaseTransaction
  )
  // Nothing is charged in the caller's transaction.
  expect(transfer).not.toHaveBeenCalled()
  await next()
  expect(jest.mocked(transfer).mock.calls).toEqual([
    [
      expect.objectContaining({
        category: 'BOT_COMMENT_FEE',
        fromId: 'author',
        toType: 'BANK',
        amount: FLAT_COMMENT_FEE,
      }),
    ],
  ])
  expect(
    jest.mocked(broadcastNewComment).mock.invocationCallOrder[0]
  ).toBeLessThan(jest.mocked(transfer).mock.invocationCallOrder[0])
})

test('a comment made in a session pays no fee', async () => {
  const { continue: next } = await createCommentOnContractInternal(
    'market',
    auth,
    { content }
  )
  await next()
  expect(transfer).not.toHaveBeenCalled()
})

test('a market comment is stored as written, whatever its length or formatting', async () => {
  const formatted = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Bold claim', marks: [{ type: 'bold' }] },
          {
            type: 'text',
            text: 'source',
            marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
          },
        ],
      },
      {
        type: 'bulletList',
        content: [
          {
            type: 'listItem',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'one' }] },
            ],
          },
        ],
      },
      // Long, but well inside the market's limit.
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'y'.repeat(2500) }],
      },
    ],
  }
  const { result } = await comment({ content: formatted })
  expect(result.content).toEqual(formatted)
  expect(storedComment().content).toEqual(formatted)
})

test('a trade reply is stored with its trade and notifies once', async () => {
  // The bet the comment replies to.
  pg.one = jest.fn().mockResolvedValue({
    bet_id: 'bet1',
    contract_id: 'market',
    user_id: 'trader',
    created_time: '2026-11-01T00:00:00.000Z',
    updated_time: '2026-11-01T00:00:00.000Z',
    data: { id: 'bet1', contractId: 'market', userId: 'trader', amount: 10 },
  })
  const { continue: next } = await comment({ content, replyToBetId: 'bet1' })
  await next()
  expect(storedComment().betId).toBe('bet1')
  expect(onCreateCommentOnContract).toHaveBeenCalledTimes(1)
})

test('only admins and moderators can post a mod comment', async () => {
  await expect(comment({ content, isModComment: true })).rejects.toMatchObject({
    code: 403,
  })
  expect(pg.none).not.toHaveBeenCalled()
})
