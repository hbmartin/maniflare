import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import type { ContractComment } from 'common/comment'
import { creatorOf, seedBet, seedMarket } from './fixtures'
import {
  apiCall,
  captureLogs,
  json,
  member,
  operatorMember,
  seed,
  settle,
  type Member,
} from './helpers'

// "@name" in comments and rules through the Worker: the names saved with the
// text, and who hears of them. The steps share one database and run in order.

type Notice = { userId: string; reason: string; sourceUserUsername: string; sourceId: string }

const data = async (sql: string, ...params: unknown[]) =>
  (
    await env.DB.prepare(sql)
      .bind(...params)
      .all<{ data: string }>()
  ).results.map((row) => JSON.parse(row.data))
const MENTIONS = ['tagged_user', 'tagged_all_traders']
/** The mention notices about a comment or market, as [who, why]. */
const mentionNotices = async (sourceId: string) => {
  await settle()
  const notices: Notice[] = await data(
    `select data from user_notifications where data ->> 'sourceId' = ? order by rowid`,
    sourceId
  )
  return notices.filter((notice) => MENTIONS.includes(notice.reason))
}
const told = async (sourceId: string) =>
  (await mentionNotices(sourceId)).map((notice) => [notice.userId, notice.reason])

beforeAll(captureLogs)

describe('mentions', () => {
  let alice: Member // the Market's creator
  let bob: Member
  let carol: Member
  let moddy: Member
  let gone: Member

  const comment = async (who: Member, content: string) =>
    json<ContractComment>(await apiCall(who, 'comment', { contractId: 'mkt', content }))
  const edit = async (who: Member, commentId: string, content: string) =>
    json(await apiCall(who, 'edit-comment', { contractId: 'mkt', commentId, content }))
  const storedComment = async (id: string) =>
    (await data(`select data from contract_comments where comment_id = ?`, id))[0]
  const storedMarket = async (id: string) =>
    (await data(`select data from contracts where id = ?`, id))[0]

  beforeAll(async () => {
    await operatorMember()
    alice = await member('alice', { startingMana: 5000 })
    bob = await member('Bob')
    carol = await member('carol')
    moddy = await member('moddy', { role: 'mod' })
    gone = await member('gone')
    await env.DB.prepare(`update users set deactivated_time = 1 where id = ?`).bind(gone.id).run()
    await seedMarket(creatorOf(alice, 'alice'), 'mkt', { question: 'Will it rain tomorrow?' })
  })

  describe('in a comment', () => {
    it('saves the names of active Members as they spell them, and tells them once', async () => {
      const posted = await comment(carol, 'hi @bob, @BOB and @gone. Not @nobody, or x@alice.com')
      expect(posted.mentions).toEqual(['Bob'])
      expect((await storedComment(posted.id)).mentions).toEqual(['Bob'])
      // Bob doesn't follow the market.
      expect(await told(posted.id)).toEqual([[bob.id, 'tagged_user']])
    })

    it('saves nothing when no one is mentioned, or a Member mentions themself', async () => {
      expect(await comment(carol, 'hi')).not.toHaveProperty('mentions')
      const self = await comment(carol, 'I, @carol, say so')
      expect(self.mentions).toEqual(['carol'])
      expect(await told(self.id)).toEqual([])
    })

    it("tells everyone who bet with @traders, from the market's creator or a Mod", async () => {
      await seedBet(bob, 'mkt')
      // Carol's order hasn't filled, so they haven't bet yet.
      await seedBet(carol, 'mkt', { amount: 0, orderAmount: 10, limitProb: 0.1, isFilled: false })
      for (const who of [alice, moddy]) {
        const posted = await comment(who, 'News for @traders')
        expect(posted).not.toHaveProperty('mentions')
        expect(await told(posted.id)).toEqual([[bob.id, 'tagged_all_traders']])
      }
      expect(await told((await comment(carol, 'News for @traders')).id)).toEqual([])
    })

    it('tells those who voted in a poll with @traders', async () => {
      await seedMarket(creatorOf(alice, 'alice'), 'poll', { question: 'Which day?' })
      await seed('votes', { id: 'v1', contract_id: 'poll', user_id: carol.id })
      const posted = await json<ContractComment>(
        await apiCall(alice, 'comment', { contractId: 'poll', content: 'Closing soon, @traders' })
      )
      expect(await told(posted.id)).toEqual([[carol.id, 'tagged_all_traders']])
    })

    it('tells the Members an edit adds, and clears the names it removes', async () => {
      const posted = await comment(carol, 'hi @bob')
      expect(await edit(carol, posted.id, 'hi @bob and @alice')).toEqual({
        success: true,
        mentions: expect.arrayContaining(['Bob', 'alice']),
      })
      expect(await told(posted.id)).toEqual([
        [bob.id, 'tagged_user'],
        [alice.id, 'tagged_user'],
      ])

      expect((await edit(carol, posted.id, 'hi')).mentions).toEqual([])
      expect((await storedComment(posted.id)).mentions).toEqual([])
      expect(await told(posted.id)).toHaveLength(2)
    })
  })

  describe("in a market's rules", () => {
    let marketId: string
    const update = async (who: Member, props: Record<string, unknown>) =>
      json(await apiCall(who, 'market/:contractId/update', { contractId: marketId, ...props }))

    it("tells a Member who doesn't follow the creator, by the name they have now", async () => {
      const market = await json(
        await apiCall(alice, 'market', {
          question: 'Will the bridge open?',
          description: 'Resolves as @bob says.',
          outcomeType: 'BINARY',
          initialProb: 50,
          liquidityTier: 100,
        })
      )
      marketId = market.id
      expect((await storedMarket(marketId)).mentions).toEqual(['Bob'])
      expect(await told(marketId)).toEqual([[bob.id, 'tagged_user']])
    })

    it('tells the Members an edit adds, from whoever made it', async () => {
      await update(moddy, { description: 'Resolves as @bob or @carol says.' })
      expect((await storedMarket(marketId)).mentions.toSorted()).toEqual(['Bob', 'carol'])
      const notices = await mentionNotices(marketId)
      expect(notices.map((notice) => [notice.userId, notice.sourceUserUsername])).toEqual([
        [bob.id, 'alice'],
        [carol.id, 'moddy'],
      ])
    })

    it('keeps the names through an edit of something else, and clears them with the text', async () => {
      await update(alice, { question: 'Will the new bridge open?' })
      expect((await storedMarket(marketId)).mentions).toHaveLength(2)
      await update(alice, { description: '' })
      expect((await storedMarket(marketId)).mentions).toEqual([])
      expect(await told(marketId)).toHaveLength(2)
    })
  })

  it('lets no Member take the name @traders uses', async () => {
    await json(await apiCall(bob, 'me/update', { username: 'Traders' }), 403)
  })
})
