import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import { MAX_COMMENT_LENGTH, type ContractComment } from 'common/comment'
import { creatorOf, seedBet, seedMarket } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, settle, type Member } from './helpers'

// The comments domain through the Worker: comments and replies, threads,
// edits and moderation, reviews, and likes and dislikes. The steps share one
// database and run in order.

const one = async <T = any>(sql: string, ...params: unknown[]) =>
  (await env.DB.prepare(sql)
    .bind(...params)
    .first<T>()) as T
const all = async <T = any>(sql: string, ...params: unknown[]) =>
  (
    await env.DB.prepare(sql)
      .bind(...params)
      .all<T>()
  ).results
const ids = (comments: { id: string }[]) => comments.map((c) => c.id)
const pathOf = (c: ContractComment) => `contracts/${c.contractId}/comments/${c.id}`

beforeAll(captureLogs)

describe('comments', () => {
  let alice: Member // the Market's creator
  let bob: Member
  let carol: Member
  let moddy: Member
  let top: ContractComment
  let reply: ContractComment

  const comment = (who: Member, props: Record<string, unknown>) =>
    apiCall(who, 'comment', { contractId: 'mkt', ...props }).then((r) => json<ContractComment>(r))
  const stored = (id: string) =>
    one<{ data: string; likes: number; dislikes: number }>(
      `select data, likes, dislikes from contract_comments where comment_id = ?`,
      id
    ).then((r) => ({
      ...JSON.parse(r.data),
      likes: r.likes,
      dislikes: r.dislikes,
    }))

  beforeAll(async () => {
    await operatorMember()
    alice = await member('alice')
    bob = await member('bob')
    carol = await member('carol')
    moddy = await member('moddy', { role: 'mod' })
    await seedMarket(creatorOf(alice, 'Alice'), 'mkt', {
      question: 'Will it rain tomorrow?',
    })
  })

  describe('posting', () => {
    it('posts a comment, tagged with the bet just before it', async () => {
      const bet = await seedBet(bob, 'mkt', {
        createdTime: Date.now() - 60_000,
      })
      top = await comment(bob, { content: 'Rain is likely' })
      expect(top).toMatchObject({
        userId: bob.id,
        contractId: 'mkt',
        contractSlug: 'mkt',
        commentType: 'contract',
      })
      await settle()
      expect(await stored(top.id)).toMatchObject({
        betId: bet.id,
        betAmount: 100,
        commentorPositionOutcome: 'YES',
      })
      // Commenting follows the Market and marks it as discussed.
      expect(
        await one(
          `select 1 as f from contract_follows where contract_id = 'mkt' and follow_id = ?`,
          bob.id
        )
      ).toEqual({ f: 1 })
      const contract = await one<{ data: string }>(`select data from contracts where id = 'mkt'`)
      expect(JSON.parse(contract.data).lastCommentTime).toBe(top.createdTime)
      // The creator hears about it.
      const notes = await all(`select data from user_notifications where user_id = ?`, alice.id)
      expect(notes.map((n) => JSON.parse(n.data).sourceId)).toContain(top.id)
    })

    it('replies to top-level comments only', async () => {
      reply = await comment(carol, {
        content: 'Drought says no',
        replyToCommentId: top.id,
      })
      expect(reply.replyToCommentId).toBe(top.id)
      await json(
        await apiCall(bob, 'comment', {
          contractId: 'mkt',
          content: 'nested',
          replyToCommentId: reply.id,
        }),
        400
      )
      await json(
        await apiCall(bob, 'comment', {
          contractId: 'mkt',
          content: 'lost',
          replyToCommentId: 'nope',
        }),
        404
      )
      await json(await apiCall(bob, 'comment', { contractId: 'mkt' }), 400)
    })

    it('reads threads', async () => {
      const threads = await json(await apiCall(bob, 'comment-threads', { contractId: 'mkt' }))
      expect(ids(threads.parentComments)).toEqual([top.id])
      expect(ids(threads.replyComments)).toEqual([reply.id])

      const thread = await json(
        await apiCall(bob, 'comment-thread', {
          contractId: 'mkt',
          commentId: reply.id,
        })
      )
      expect(thread.parentComment.id).toBe(top.id)
      expect(ids(thread.replyComments)).toEqual([reply.id])
      expect(thread.nextParentComments).toEqual([])
    })

    it('lists comments by Market, slug or User', async () => {
      const oldest = await json(
        await apiCall(bob, 'comments', { contractId: 'mkt', order: 'oldest' })
      )
      expect(ids(oldest)).toEqual([top.id, reply.id])
      const bySlug = await json(await apiCall(bob, 'comments', { contractSlug: 'mkt' }))
      expect(ids(bySlug)).toEqual([reply.id, top.id])
      const byUser = await json(await apiCall(bob, 'comments', { userId: carol.id }))
      expect(ids(byUser)).toEqual([reply.id])
      await json(await apiCall(bob, 'comments', {}), 400)

      const found = await json(
        await apiCall(bob, 'user-comments', {
          userId: carol.id,
          term: 'DROUGHT',
        })
      )
      expect(ids(found)).toEqual([reply.id])
      // LIKE wildcards in the term are literal.
      expect(
        await json(await apiCall(bob, 'user-comments', { userId: carol.id, term: '%' }))
      ).toEqual([])
    })
  })

  describe('editing and moderation', () => {
    it("edits a User's own comment and logs the old version", async () => {
      await json(
        await apiCall(bob, 'edit-comment', {
          contractId: 'mkt',
          commentId: top.id,
          content: 'Rain is certain',
        })
      )
      const edited = await stored(top.id)
      expect(edited.content).toBe('Rain is certain')
      expect(edited.editedTime).toEqual(expect.any(Number))
      const log = await all(
        `select editor_id, data from contract_comment_edits where comment_id = ?`,
        top.id
      )
      expect(log).toHaveLength(1)
      expect(log[0].editor_id).toBe(bob.id)
      expect(JSON.parse(log[0].data).content).toBe('Rain is likely')

      await json(
        await apiCall(carol, 'edit-comment', {
          contractId: 'mkt',
          commentId: top.id,
          content: 'mine now',
        }),
        403
      )
    })

    it('lets the creator hide and pin, and only Mods delete', async () => {
      const hide = (who: Member, c: ContractComment, action?: string) =>
        apiCall(who, 'hide-comment', { commentPath: pathOf(c), action })

      await json(await hide(alice, reply))
      expect((await stored(reply.id)).hidden).toBe(true)
      await json(await hide(alice, reply))
      expect((await stored(reply.id)).hidden).toBe(false)
      await json(await hide(bob, reply), 403)

      await json(await apiCall(alice, 'pin-comment', { commentPath: pathOf(top) }))
      expect((await stored(top.id)).pinned).toBe(true)
      await json(await apiCall(carol, 'pin-comment', { commentPath: pathOf(top) }), 403)

      await json(await hide(alice, reply, 'delete'), 403)
      await json(await hide(moddy, reply, 'delete'))
      expect((await stored(reply.id)).deleted).toBe(true)
      const listed = await json(await apiCall(bob, 'comments', { contractId: 'mkt' }))
      expect(ids(listed)).toEqual([top.id])

      // A Mod's comment can't be hidden.
      const modNote = await comment(moddy, { content: 'Please be civil' })
      await json(await hide(alice, modNote), 403)
    })
  })

  describe('reactions', () => {
    const react = (who: Member, props: Record<string, unknown>) =>
      apiCall(who, 'react', {
        contentId: top.id,
        contentType: 'comment',
        ...props,
      }).then((r) => json(r))
    const counts = async () => {
      const { likes, dislikes } = await stored(top.id)
      return { likes, dislikes }
    }

    it('keeps one like or dislike per User, and the counts', async () => {
      await react(carol, {})
      expect(await counts()).toEqual({ likes: 1, dislikes: 0 })
      await react(carol, { reactionType: 'dislike' })
      expect(await counts()).toEqual({ likes: 0, dislikes: 1 })
      await react(carol, { reactionType: 'dislike', remove: true })
      expect(await counts()).toEqual({ likes: 0, dislikes: 0 })

      await Promise.all([react(carol, {}), react(carol, {}), react(alice, {})])
      expect(await counts()).toEqual({ likes: 2, dislikes: 0 })
      const reactions = await json(
        await apiCall(bob, 'comment-reactions', {
          contentIds: [top.id],
          contentType: 'comment',
        })
      )
      expect(reactions.map((r: { user_id: string }) => r.user_id).sort()).toEqual(
        [alice.id, carol.id].sort()
      )

      await settle()
      expect(
        await one(
          `select 1 as f from user_notifications where user_id = ? and notification_id = ?`,
          bob.id,
          `${carol.id}-${top.id}-like`
        )
      ).toEqual({ f: 1 })
    })

    it('keeps one emoji per Member on a bet, never on their own', async () => {
      const bet = await seedBet(bob, 'mkt')
      const onBet = (who: Member, reactionType: string, remove?: boolean) =>
        apiCall(who, 'react', { contentId: bet.id, contentType: 'bet', reactionType, remove })
      await json(await onBet(carol, 'fire'))
      await json(await onBet(carol, 'clown'))
      await json(await onBet(alice, 'brain'))
      const read = async () =>
        (
          await json(
            await apiCall(bob, 'comment-reactions', { contentIds: [bet.id], contentType: 'bet' })
          )
        )
          .map((r: { user_id: string; reaction_type: string }) => [r.user_id, r.reaction_type])
          .sort()
      expect(await read()).toEqual(
        [
          [carol.id, 'clown'],
          [alice.id, 'brain'],
        ].sort()
      )
      expect(
        await all(
          `select distinct content_owner_id from user_reactions where content_id = ?`,
          bet.id
        )
      ).toEqual([{ content_owner_id: bob.id }])

      await json(await onBet(carol, 'clown', true))
      expect(await read()).toEqual([[alice.id, 'brain']])
      // A like is for comments and Markets; the bettor can't react to their own bet.
      await json(await onBet(carol, 'like'), 400)
      await json(await onBet(bob, 'fire'), 403)
      await json(
        await apiCall(carol, 'react', {
          contentId: 'mkt',
          contentType: 'contract',
          reactionType: 'fire',
        }),
        400
      )
    })

    it('likes Markets', async () => {
      await react(bob, { contentId: 'mkt', contentType: 'contract' })
      expect(
        await all(`select user_id, content_owner_id from user_reactions where content_id = 'mkt'`)
      ).toEqual([{ user_id: bob.id, content_owner_id: alice.id }])
      await json(
        await apiCall(bob, 'react', {
          contentId: 'nope',
          contentType: 'comment',
        }),
        404
      )
    })
  })

  describe('reviews', () => {
    it("reviews another User's Market, once each", async () => {
      const review = (who: Member, rating: number) =>
        apiCall(who, 'leave-review', { marketId: 'mkt', rating })
      await json(await review(bob, 4))
      await json(await review(bob, 2))
      expect(await all(`select reviewer_id, vendor_id, rating from reviews`)).toEqual([
        { reviewer_id: bob.id, vendor_id: alice.id, rating: 2 },
      ])
      await json(await review(alice, 5), 403)

      // A review's text sits in a JSON column, as a JSON string.
      await json(await apiCall(bob, 'leave-review', { marketId: 'mkt', rating: 4, review: '42' }))
      expect(await all(`select content from reviews`)).toEqual([{ content: '"42"' }])
      await json(
        await apiCall(bob, 'leave-review', {
          marketId: 'mkt',
          rating: 4,
          review: { type: 'doc', content: [] },
        }),
        400
      )
    })
  })

  it('stores plain text as written, and refuses anything else', async () => {
    await seedMarket(creatorOf(alice, 'Alice'), 'plain', {
      question: 'Will it snow?',
    })
    const text = '<img src=x onerror=alert(1)>\nhttps://a.test/pic.png'
    const posted = await comment(bob, { contractId: 'plain', content: `${text}\n\n` })
    // Kept as text: the page escapes it, and a lone link shows as an image.
    expect((await stored(posted.id)).content).toBe(text)

    const doc = { type: 'doc', content: [{ type: 'paragraph' }] }
    for (const props of [
      { content: doc },
      { content: 'hi', html: '<p>hi</p>' },
      { content: 'hi', markdown: '**hi**' },
      { content: '   ' },
      { content: 'x'.repeat(MAX_COMMENT_LENGTH + 1) },
    ])
      await json(await apiCall(bob, 'comment', { contractId: 'plain', ...props }), 400)
    await json(
      await apiCall(bob, 'edit-comment', {
        contractId: 'plain',
        commentId: posted.id,
        content: doc,
      }),
      400
    )
  })

  it('accepts comment views', async () => {
    expect(
      await json(
        await apiCall(bob, 'record-comment-view', {
          contractId: 'mkt',
          commentId: top.id,
        })
      )
    ).toEqual({ status: 'success' })
  })
})
