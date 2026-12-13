// A bet can be placed as a reply to a comment: the bet button under a comment
// sends the comment's id along with the bet. Once the bet is written,
// on-create-bet adds up the bets that reply to that comment, writes the totals
// onto the comment and tells the comment's author. It looked the comment up by
// comment id alone, so a bet on one market could name a comment on another.
// That comment's totals were then replaced with the first market's bets, and
// its author was told about a bet on a market the comment is not on.
//
// A reply now counts only when its comment is on the bet's market or on that
// market's sibling: comments are kept on the mana market, and a bet on the
// cash market beside it replies to one there. The bet itself is not refused,
// and it keeps the id it was sent with. So the list of a market's bets that
// reply to comments (getBetsWithFilter with commentRepliesOnly, which the
// market page asks for) applies the same rule, and no longer returns a bet
// whose comment is somewhere else.
//
// The real onCreateBets runs here, as place-bet runs it after writing a bet,
// and the real getBetsWithFilter. The comments, bets and markets are rows in
// the D1 schema (shared/test/d1), read and written by the code's own SQL
// (getCommentSafe, getBetsRepliedToComment, updateData, the bets filter). Each
// bet is written as place-bet writes it, with the bulk insert. onCreateBets
// reads its markets from stand-ins; users and the notification are stand-ins
// too. No live database or network is used.
import { describe, test, expect, beforeEach, vi } from 'vitest'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/utils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/utils')>()),
  getContract: vi.fn(),
  getUser: vi.fn(),
  getUsers: vi.fn(),
  log: Object.assign(vi.fn(), { warn: vi.fn(), error: vi.fn() }),
}))
vi.mock('shared/create-notification', () => ({
  createBetReplyToCommentNotification: vi.fn(),
}))
// The rest of what onCreateBets does after a bet. None of it is under test.
vi.mock('api/helpers/debounce', () => ({ debounce: vi.fn() }))
vi.mock('api/follow-contract', () => ({ followContractInternal: vi.fn() }))
vi.mock('shared/generate-leagues', () => ({
  addToLeagueIfNotInOne: vi.fn(),
}))
vi.mock('shared/helpers/add-house-subsidy', () => ({
  addHouseSubsidy: vi.fn(),
  addHouseSubsidyToAnswer: vi.fn(),
}))
vi.mock('shared/helpers/user-contract-metrics', () => ({
  getContractMetrics: vi.fn(),
}))
vi.mock('shared/supabase/users', () => ({ broadcastUserUpdates: vi.fn() }))
vi.mock('shared/websockets/helpers', () => ({
  broadcastNewBets: vi.fn(),
  broadcastOrders: vi.fn(),
  broadcastUpdatedAnswers: vi.fn(),
  broadcastUpdatedContract: vi.fn(),
  broadcastUpdatedMetrics: vi.fn(),
  broadcastUpdatedUser: vi.fn(),
}))

import { onCreateBets } from 'api/on-create-bet'
import { Bet } from 'common/bet'
import { ContractComment } from 'common/comment'
import { Contract } from 'common/contract'
import { noFees } from 'common/fees'
import { User } from 'common/user'
import { createBetReplyToCommentNotification } from 'shared/create-notification'
import { bulkInsertBetsQuery, getBetsWithFilter } from 'shared/supabase/bets'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import {
  sqliteAvailable,
  testDatabase,
  type TestDatabase,
} from 'shared/test/d1'
import { getContract } from 'shared/utils'

const describeSqlite = sqliteAvailable ? describe : describe.skip

const CREATOR = 'creator'
const COMMENTER = 'commenter'
const BETTOR = 'bettor'
// Has bet before, so nothing a first bet sets off runs here.
const bettor = {
  id: BETTOR,
  name: BETTOR,
  username: BETTOR,
  lastBetTime: 1,
} as User

const market = (
  id: string,
  token: 'MANA' | 'CASH',
  siblingContractId?: string
) =>
  ({
    id,
    slug: id,
    question: id,
    creatorId: CREATOR,
    creatorUsername: CREATOR,
    mechanism: 'cpmm-1',
    outcomeType: 'BINARY',
    token,
    siblingContractId,
    visibility: 'public',
  } as unknown as Contract)
// Market A has no sibling, as most markets. Market B has a cash market
// beside it.
const markets: { [id: string]: Contract } = {
  'market-a': market('market-a', 'MANA'),
  'market-b': market('market-b', 'MANA', 'market-b-cash'),
  'market-b-cash': market('market-b-cash', 'CASH', 'market-b'),
}

const COMMENTED_AT = 1_700_000_000_000
// One comment on each mana market, both by the same commenter.
const comment = (
  id: string,
  contractId: string,
  betReplyAmountsByOutcome?: { [outcome: string]: number }
) =>
  ({
    id,
    contractId,
    userId: COMMENTER,
    userName: COMMENTER,
    userUsername: COMMENTER,
    commentType: 'contract',
    contractSlug: contractId,
    contractQuestion: contractId,
    content: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'A comment' }] },
      ],
    },
    createdTime: COMMENTED_AT,
    visibility: 'public',
    ...(betReplyAmountsByOutcome ? { betReplyAmountsByOutcome } : {}),
  } as ContractComment)

let betCount = 0
const replyBet = (
  contractId: string,
  replyToCommentId: string,
  outcome: 'YES' | 'NO',
  amount: number
): Bet => {
  betCount++
  return {
    id: `bet-${betCount}`,
    userId: BETTOR,
    contractId,
    createdTime: COMMENTED_AT + betCount * 60_000,
    amount,
    shares: amount * 2,
    outcome,
    probBefore: 0.5,
    probAfter: 0.5,
    fees: noFees,
    isRedemption: false,
    replyToCommentId,
  }
}

type Row = { [column: string]: unknown }

describeSqlite('bets that reply to a comment', () => {
  let t: TestDatabase

  const rows = (sql: string) => t.query<Row>(sql)
  // Bets, written as place-bet writes them.
  const writeBets = (bets: Bet[]) => t.sqlite.exec(bulkInsertBetsQuery(bets))
  const addComment = (c: ContractComment) =>
    t.insert('contract_comments', {
      contract_id: c.contractId,
      comment_id: c.id,
      data: c,
    })

  // Every comment row, whole: a reply that does not count must leave all of it
  // as it was.
  const stored = async () =>
    rows(
      `select contract_id, comment_id, user_id, visibility, likes, dislikes,
      created_time, data
    from contract_comments order by contract_id, comment_id`
    )
  const totalsOf = async (commentId: string) =>
    (
      JSON.parse(
        rows(
          `select data from contract_comments where comment_id = '${commentId}'`
        )[0].data as string
      ) as ContractComment
    ).betReplyAmountsByOutcome

  // What place-bet does with a bet: its transaction writes the bet row, then
  // onCreateBets is run with the bets it wrote.
  const place = async (bet: Bet) => {
    writeBets([bet])
    await onCreateBets({
      fullBets: [bet],
      contract: markets[bet.contractId],
      user: bettor,
      cancelledLimitOrders: [],
      makers: [],
      updatedMakers: [],
      streakIncremented: false,
      bonusTxn: undefined,
      updatedMetrics: [],
      userUpdates: undefined,
      contractUpdate: undefined,
      answerUpdates: undefined,
    } as unknown as Parameters<typeof onCreateBets>[0])
    return bet
  }

  // The comment's author was told once, about this bet on this market.
  const expectAuthorTold = (bet: Bet, commentId: string) => {
    expect(createBetReplyToCommentNotification).toHaveBeenCalledTimes(1)
    expect(createBetReplyToCommentNotification).toHaveBeenCalledWith(
      COMMENTER,
      markets[bet.contractId],
      bet,
      bettor,
      expect.objectContaining({ id: commentId }),
      t.db
    )
  }

  // The other comment is exactly as it was.
  const expectOtherUntouched = async (commentId: string, before: Row[]) => {
    const now = (await stored()).find((row) => row.comment_id === commentId)
    expect(now).toEqual(before.find((row) => row.comment_id === commentId))
  }

  beforeEach(() => {
    vi.clearAllMocks()
    betCount = 0
    t = testDatabase()
    t.insert(
      'contracts',
      Object.values(markets).map((m) => ({ id: m.id, data: m }))
    )
    // Nobody has replied to the comment on market A with a bet. The comment on
    // market B has two such replies, M$40 on YES on its own market and 15 on NO
    // on the cash market beside it, and the totals they left on it.
    addComment(comment('on-a', 'market-a'))
    addComment(comment('on-b', 'market-b', { YES: 40, NO: 15 }))
    writeBets([
      replyBet('market-b', 'on-b', 'YES', 40),
      replyBet('market-b-cash', 'on-b', 'NO', 15),
    ])
    vi.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
    vi.mocked(getContract).mockImplementation(
      async (_pg, contractId) => markets[contractId]
    )
  })

  test('the fixtures: one comment on each mana market, and two earlier bets in reply to the one on market B', async () => {
    expect(
      (await stored()).map((row) => [row.contract_id, row.comment_id])
    ).toEqual([
      ['market-a', 'on-a'],
      ['market-b', 'on-b'],
    ])
    expect(await totalsOf('on-a')).toBeUndefined()
    expect(await totalsOf('on-b')).toEqual({ YES: 40, NO: 15 })
    expect(
      rows(
        `select contract_id, outcome, amount, data->>'replyToCommentId' as reply_to
      from contract_bets order by created_time`
      )
    ).toEqual([
      { contract_id: 'market-b', outcome: 'YES', amount: 40, reply_to: 'on-b' },
      {
        contract_id: 'market-b-cash',
        outcome: 'NO',
        amount: 15,
        reply_to: 'on-b',
      },
    ])
  })

  describe('a bet that names a comment on another market', () => {
    // Before the check the first of these replaced the M$40 and 15 on market
    // B's comment with its own 5, and the comment's author was told of a reply
    // on market A.
    test.each([
      ['a market with no sibling', 'market-a', 'on-b'],
      ['a mana market with a cash market beside it', 'market-b', 'on-a'],
      ['the cash market beside another market', 'market-b-cash', 'on-a'],
    ])(
      "on %s, leaves that comment's row as it was and tells nobody",
      async (_, betMarket, commentId) => {
        const before = await stored()
        await place(replyBet(betMarket, commentId, 'YES', 5))
        expect(await stored()).toEqual(before)
        expect(createBetReplyToCommentNotification).not.toHaveBeenCalled()
      }
    )

    test('does the same when it is a limit order that fills nothing', async () => {
      // An order that fills nothing is a bet of M$0. Before the check it set the
      // comment's totals to 0 on YES.
      const before = await stored()
      await place({
        ...replyBet('market-a', 'on-b', 'YES', 0),
        orderAmount: 1,
        limitProb: 0.01,
        isFilled: false,
        isCancelled: false,
        fills: [],
      })
      expect(await stored()).toEqual(before)
      expect(createBetReplyToCommentNotification).not.toHaveBeenCalled()
    })

    test("is not counted by a later reply on the comment's own market either", async () => {
      const stray = await place(replyBet('market-a', 'on-b', 'YES', 5))
      expect(createBetReplyToCommentNotification).not.toHaveBeenCalled()
      const reply = await place(replyBet('market-b', 'on-b', 'YES', 10))
      expect(await totalsOf('on-b')).toEqual({ YES: 50, NO: 15 })
      expectAuthorTold(reply, 'on-b')
      // The stray bet was placed all the same, and still names the comment.
      expect(
        rows(
          `select contract_id, data->>'replyToCommentId' as reply_to
        from contract_bets where bet_id = '${stray.id}'`
        )
      ).toEqual([{ contract_id: 'market-a', reply_to: 'on-b' }])
    })

    test("is skipped too when the comment's stored data has no market", async () => {
      // No such comment exists: the API writes a comment's market into its data
      // as well as its row. The table does not require that, though. Where it is
      // missing, a market with no sibling has no second id to compare, and the
      // missing one must not pass for it.
      t.sqlite.exec(
        `update contract_comments set data = json_remove(data, '$.contractId')
      where comment_id = 'on-b'`
      )
      const before = await stored()
      await place(replyBet('market-a', 'on-b', 'YES', 5))
      expect(await stored()).toEqual(before)
      expect(createBetReplyToCommentNotification).not.toHaveBeenCalled()
    })
  })

  describe("a bet on the comment's own market", () => {
    test('still sets the totals of a comment nobody had replied to, and tells its author', async () => {
      const before = await stored()
      const bet = await place(replyBet('market-a', 'on-a', 'YES', 5))
      expect(await totalsOf('on-a')).toEqual({ YES: 5 })
      expectAuthorTold(bet, 'on-a')
      await expectOtherUntouched('on-b', before)
    })

    test('still adds to totals that include bets on the cash market beside it', async () => {
      const before = await stored()
      const bet = await place(replyBet('market-b', 'on-b', 'NO', 25))
      expect(await totalsOf('on-b')).toEqual({ YES: 40, NO: 40 })
      expectAuthorTold(bet, 'on-b')
      await expectOtherUntouched('on-a', before)
    })
  })

  describe("a bet on the cash market beside the comment's market", () => {
    test("still adds to the comment's totals and tells its author", async () => {
      const before = await stored()
      const bet = await place(replyBet('market-b-cash', 'on-b', 'YES', 10))
      expect(await totalsOf('on-b')).toEqual({ YES: 50, NO: 15 })
      expectAuthorTold(bet, 'on-b')
      await expectOtherUntouched('on-a', before)
    })
  })

  test('a bet that names a comment that does not exist still writes nothing and tells nobody', async () => {
    const before = await stored()
    await place(replyBet('market-a', 'no-such-comment', 'YES', 5))
    expect(await stored()).toEqual(before)
    expect(createBetReplyToCommentNotification).not.toHaveBeenCalled()
  })

  describe("the list of a market's bets that reply to comments", () => {
    // The ids of the bets the filter returns, newest first, as the market page
    // asks for them. The two earlier replies are bet-1, on market B, and bet-2,
    // on the cash market beside it.
    const replies = async (contractId?: string | string[]) =>
      (
        await getBetsWithFilter(t.db, {
          contractId,
          commentRepliesOnly: true,
          limit: 1000,
        })
      ).map((bet) => bet.id)
    const allBets = async (contractId: string) =>
      (await getBetsWithFilter(t.db, { contractId, limit: 1000 })).map(
        (bet) => bet.id
      )
    // Only the bet row is needed here: the list is read from the rows alone.
    const write = async (bet: Bet) => {
      writeBets([bet])
      return bet
    }

    test("has a market's replies to its own comments, and a cash market's replies to comments on the mana market beside it", async () => {
      expect(await replies('market-a')).toEqual([])
      expect(await replies('market-b')).toEqual(['bet-1'])
      expect(await replies('market-b-cash')).toEqual(['bet-2'])

      const reply = await write(replyBet('market-a', 'on-a', 'YES', 5))
      expect(await replies('market-a')).toEqual([reply.id])
    })

    test.each([
      ['a market with no sibling', 'market-a', 'on-b'],
      ['a mana market with a cash market beside it', 'market-b', 'on-a'],
      ['the cash market beside another market', 'market-b-cash', 'on-a'],
    ])(
      'leaves out a bet on %s that names a comment elsewhere',
      async (_, betMarket, commentId) => {
        // Before, any bet with a comment id was listed for its own market.
        const before = await replies(betMarket)
        const stray = await write(replyBet(betMarket, commentId, 'YES', 5))

        expect(await replies(betMarket)).toEqual(before)
        // Nor is it among the replies on the comment's own market.
        expect(await replies(['market-a', 'market-b'])).toEqual(['bet-1'])
        // It is still one of its market's bets.
        expect(await allBets(betMarket)).toContain(stray.id)
      }
    )

    test('leaves out a bet that names a comment that does not exist', async () => {
      const stray = await write(
        replyBet('market-a', 'no-such-comment', 'YES', 5)
      )

      expect(await replies('market-a')).toEqual([])
      expect(await allBets('market-a')).toEqual([stray.id])
    })

    test('goes by the market the comment row is on, whatever its stored data says', async () => {
      // The comment on market A, with a market in its data that it is not on.
      t.sqlite.exec(
        `update contract_comments
      set data = json_set(data, '$.contractId', 'market-b')
      where comment_id = 'on-a'`
      )
      const reply = await write(replyBet('market-a', 'on-a', 'YES', 5))
      await write(replyBet('market-b', 'on-a', 'YES', 5))

      expect(await replies('market-a')).toEqual([reply.id])
      expect(await replies('market-b')).toEqual(['bet-1'])
    })

    test('counts by the same rule', async () => {
      await write(replyBet('market-b', 'on-b', 'YES', 10))
      await write(replyBet('market-b', 'on-a', 'YES', 5))

      expect(
        await getBetsWithFilter(t.db, {
          contractId: 'market-b',
          commentRepliesOnly: true,
          count: true,
        })
      ).toEqual([{ count: 2 }])
    })

    test('applies it across several markets and across all of them', async () => {
      const reply = await write(replyBet('market-a', 'on-a', 'YES', 5))
      // A stray bet on one of the markets asked for below.
      await write(replyBet('market-b', 'on-a', 'YES', 5))

      expect(await replies(['market-b', 'market-b-cash'])).toEqual([
        'bet-2',
        'bet-1',
      ])
      expect(await replies()).toEqual([reply.id, 'bet-2', 'bet-1'])
    })

    test("follows the sibling link from the bet's market, not the other way", async () => {
      // A market that names market A as its sibling, while market A names none.
      // Real pairs name each other. This pins the direction on-create-bet reads:
      // the sibling of the market the bet is on.
      t.insert('contracts', {
        id: 'market-c',
        data: {
          id: 'market-c',
          siblingContractId: 'market-a',
          visibility: 'public',
        },
      })
      addComment(comment('on-c', 'market-c'))
      const outward = await write(replyBet('market-c', 'on-a', 'YES', 5))
      await write(replyBet('market-a', 'on-c', 'YES', 5))

      expect(await replies('market-c')).toEqual([outward.id])
      expect(await replies('market-a')).toEqual([])
    })
  })
})
