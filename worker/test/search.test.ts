import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import { followedTopicsBasis } from 'common/api/market-search-types'
import type { Contract } from 'common/contract'
import { creatorOf, DAY_MS, seedBet, seedMarket, seedMetric } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, seed, type Member } from './helpers'

// The search domain through the Worker: Markets by FTS5 over questions,
// descriptions and answers, Users, Topics, and the holders of a position.

const now = Date.now()
const ids = (contracts: { id: string }[]) => contracts.map((c) => c.id).sort()

beforeAll(captureLogs)

describe('search', () => {
  let alice: Member
  let bob: Member
  let carol: Member

  const search = (props: Record<string, unknown>, who = bob) =>
    apiCall(who, 'search-markets-full', props).then((r) => json<Contract[]>(r))

  beforeAll(async () => {
    await operatorMember()
    alice = await member('alice')
    bob = await member('bob')
    carol = await member('carol')

    const byAlice = creatorOf(alice, 'Alice Smith')
    await seedMarket(byAlice, 'fed', {
      question: 'Will the Fed cut rates in 2027?',
      description: 'Resolves by the central bank.',
      importanceScore: 0.5,
      data: { createdTime: now - 3 * DAY_MS },
    })
    await seedMarket(byAlice, 'election', {
      question: 'Who wins the election?',
      outcomeType: 'MULTIPLE_CHOICE',
      answers: ['Running mate', 'Governor'],
      addAnswersMode: 'DISABLED',
      shouldAnswersSumToOne: true,
      cpmmMulti2Enabled: false,
      importanceScore: 0.8,
      data: { createdTime: now - 2 * DAY_MS },
    })
    await seedMarket(byAlice, 'closed', {
      question: 'Did rates rise last year?',
      data: { createdTime: now - 4 * DAY_MS, closeTime: now - DAY_MS },
    })
    await seedMarket(byAlice, 'hidden', {
      question: 'Secret rates question',
      visibility: 'unlisted',
    })
    await seedMarket(creatorOf(bob, 'bob'), 'bobs', {
      question: 'Will interest rates fall?',
      importanceScore: 0.1,
      data: { createdTime: now - DAY_MS },
    })

    await seed('groups', {
      id: 'g-econ',
      slug: 'economics',
      name: 'Economics',
      privacy_status: 'public',
      creator_id: alice.id,
      importance_score: 0.5,
    })
    await seed('groups', {
      id: 'g-pol',
      slug: 'us-politics',
      name: 'US Politics',
      privacy_status: 'public',
      creator_id: alice.id,
      importance_score: 0.9,
    })
    await seed('group_contracts', { group_id: 'g-econ', contract_id: 'fed' })
    await seed('group_members', {
      group_id: 'g-econ',
      member_id: bob.id,
      role: 'member',
    })
  })

  describe('Markets', () => {
    // Results depend on who asks (visibility, blocks, follows), so no cache
    // may share them.
    it.each(['search-markets', 'search-markets-full'] as const)(
      'answers %s with private, no-store',
      async (name) => {
        const res = await apiCall(bob, name, { term: 'rates' })
        expect(res.status).toBe(200)
        expect(res.headers.get('cache-control')).toBe('private, no-store')
      }
    )

    it('matches question words, stemmed, and never unlisted Markets', async () => {
      expect(ids(await search({ term: 'rates' }))).toEqual(['bobs', 'closed', 'fed'])
      // "rate" finds "rates", and stopwords don't have to appear.
      expect(ids(await search({ term: 'the rate' }))).toEqual(['bobs', 'closed', 'fed'])
    })

    it('matches as you type, descriptions and answers', async () => {
      expect(ids(await search({ term: 'elect' }))).toEqual(['election'])
      expect(ids(await search({ term: 'central bank' }))).toEqual(['fed'])
      expect(ids(await search({ term: 'governor' }))).toEqual(['election'])
      // The creator's name is searched with the description.
      expect(ids(await search({ term: 'smith' }))).toEqual(
        expect.arrayContaining(['fed', 'election'])
      )
    })

    it('reads punctuation and operators as plain words', async () => {
      for (const term of [
        'rates" OR "election',
        "rates'; drop table contracts; --",
        'NOT rates',
        '*',
        '(rates',
      ]) {
        const results = await search({ term })
        expect(Array.isArray(results)).toBe(true)
      }
      expect(ids(await search({ term: 'rates" OR "election' }))).toEqual([])
      expect(ids(await search({ term: '?!' }))).toEqual([])
    })

    it('filters by state, creator and Topic', async () => {
      expect(ids(await search({ term: 'rates', filter: 'open' }))).toEqual(['bobs', 'fed'])
      expect(ids(await search({ term: 'rates', filter: 'closed' }))).toEqual(['closed'])
      expect(ids(await search({ term: 'rates', creatorId: bob.id }))).toEqual(['bobs'])
      expect(ids(await search({ term: 'rates', topicSlug: 'economics' }))).toEqual(['fed'])
      expect(ids(await search({ topicSlug: 'followed' }))).toEqual(['fed'])
      await json(
        await apiCall(bob, 'search-markets-full', {
          term: 'rates',
          creatorId: "x' or '1'='1",
        }),
        400
      )
    })

    it('reads Followed topics with the Topics it read them from', async () => {
      type Followed = { contracts: Contract[]; followedBasis: string }
      const followed = await json<Followed>(await apiCall(bob, 'search-followed-markets', {}))
      expect(ids(followed.contracts)).toEqual(['fed'])
      // The same basis Browse makes from the member's Topics when it checks.
      const roles = await json<{ groupId: string }[]>(await apiCall(bob, 'get-my-group-roles', {}))
      expect(followed.followedBasis).toBe(followedTopicsBasis(roles.map((r) => r.groupId)))
      expect(followed.followedBasis).toBe(followedTopicsBasis(['g-econ']))
      expect(
        ids(
          (await json<Followed>(await apiCall(bob, 'search-followed-markets', { term: 'rates' })))
            .contracts
        )
      ).toEqual(['fed'])

      const loner = await member('followed_none')
      expect(await json(await apiCall(loner, 'search-followed-markets', {}))).toEqual({
        contracts: [],
        followedBasis: followedTopicsBasis([]),
      })
      await json(await apiCall(bob, 'search-followed-markets', { topicSlug: 'economics' }), 400)
    })

    it('lists every listed Market by importance without a term', async () => {
      const all = await search({})
      expect(all.map((c) => c.id)).toEqual(['election', 'fed', 'bobs', 'closed'])
      const newest = await search({ sort: 'newest', term: 'rates' })
      expect(newest.map((c) => c.id)).toEqual(['bobs', 'fed', 'closed'])
      const page = await search({
        sort: 'newest',
        beforeTime: now - 2 * DAY_MS,
      })
      expect(page.map((c) => c.id)).toEqual(['fed', 'closed'])
    })

    it('returns lite Markets', async () => {
      const lite = await json(await apiCall(bob, 'search-markets', { term: 'fed' }))
      expect(lite).toEqual([expect.objectContaining({ id: 'fed', question: expect.any(String) })])
      expect(lite[0].description).toBeUndefined()
    })

    it('pages New across a shared timestamp with blank and text searches', async () => {
      const createdTime = now + 100
      for (const id of ['cursor-b', 'cursor-a']) {
        await seedMarket(creatorOf(alice, 'alice'), id, {
          question: 'Will this cursor fixture render?',
          data: { createdTime },
        })
      }
      for (const term of ['', 'cursor fixture']) {
        const params = { sort: 'newest', creatorId: alice.id, limit: 1, term }
        const [first] = await search(params)
        expect(first.id).toBe('cursor-a')
        const second = await search({
          ...params,
          beforeTime: first.createdTime,
          beforeId: first.id,
        })
        expect(second.map((contract) => contract.id)).toEqual(['cursor-b'])
        const legacy = await search({ ...params, beforeTime: createdTime })
        expect(legacy.map((contract) => contract.id)).toEqual(term ? [] : ['election'])
      }
      for (const params of [
        { sort: 'newest', beforeId: 'cursor-a' },
        { sort: 'score', beforeTime: createdTime, beforeId: 'cursor-a' },
      ]) {
        await json(await apiCall(bob, 'search-markets-full', params), 400)
      }
    })

    it('applies blocks, visibility and topics before cutting New pages', async () => {
      const reader = await member('browse_reader')
      const creator = creatorOf(alice, 'alice')
      for (const [i, id] of [
        'browse-other-topic',
        'browse-visible',
        'browse-muted',
        'browse-unlisted',
      ].entries()) {
        await seedMarket(creator, id, {
          question: 'Will the discovery fixture work?',
          visibility: id === 'browse-unlisted' ? 'unlisted' : 'public',
          data: { createdTime: now + 1000 + i },
        })
        if (id !== 'browse-other-topic') {
          await seed('group_contracts', {
            group_id: 'g-econ',
            contract_id: id,
          })
        }
      }
      await env.DB.prepare(
        `update private_users set data = json_set(data, '$.blockedContractIds', json_array(?)) where id = ?`
      )
        .bind('browse-muted', reader.id)
        .run()

      for (const term of ['', 'discovery fixture']) {
        const page = await search(
          { term, sort: 'newest', topicSlug: 'economics', limit: 1 },
          reader
        )
        expect(page.map((contract) => contract.id)).toEqual(['browse-visible'])
      }
      expect(await search({ sort: 'newest', topicSlug: 'missing-topic' }, reader)).toEqual([])
    })

    it('lists the Markets a User recently bet on or viewed', async () => {
      await seedBet(carol, 'election', {
        createdTime: now - 2 * 60 * 60 * 1000,
      })
      await seedMetric(carol, 'election', {
        lastBetTime: now - 2 * 60 * 60 * 1000,
      })
      await seed('user_contract_views', {
        user_id: carol.id,
        contract_id: 'fed',
        page_views: 1,
        last_page_view_ts: now - 60 * 60 * 1000,
      })
      const recent = await json<Contract[]>(
        await apiCall(carol, 'recent-markets', { topicSlug: 'recent' })
      )
      expect(recent.map((c) => c.id)).toEqual(['fed', 'election'])
    })
  })

  describe('Users', () => {
    it('finds Users by username prefix, not a name on their Markets', async () => {
      const found = await json(await apiCall(bob, 'search-users', { term: 'smi' }))
      expect(found).toEqual([])
      const byUsername = await json(await apiCall(bob, 'search-users', { term: 'caro' }))
      expect(byUsername.map((u: { id: string }) => u.id)).toEqual([carol.id])
      expect(await json(await apiCall(bob, 'search-users', { term: 'zzz' }))).toEqual([])
    })

    it('leaves out Deactivated Members when asked for active ones', async () => {
      const db = env.DB
      const setDeactivated = (time: number | null) =>
        db.prepare('update users set deactivated_time = ? where id = ?').bind(time, carol.id).run()
      const find = async (params: object) =>
        ids(await json(await apiCall(bob, 'search-users', { term: 'caro', ...params })))
      await setDeactivated(Date.now())
      try {
        // Admins still find them, to reactivate them.
        expect(await find({})).toEqual([carol.id])
        expect(await find({ activeOnly: true })).toEqual([])
        const [shown] = await json(await apiCall(bob, 'users/by-id', { ids: [carol.id] }))
        expect(shown).toMatchObject({ id: carol.id, isDeactivated: true })
      } finally {
        await setDeactivated(null)
      }
      expect(await find({ activeOnly: true })).toEqual([carol.id])
    })

    it('puts the Users you follow first', async () => {
      await json(await apiCall(bob, 'follow-user', { userId: carol.id, follow: true }))
      const found = await json(await apiCall(bob, 'search-users', { term: '' }))
      expect(found[0].id).toBe(carol.id)
    })
  })

  describe('Topics', () => {
    it('finds Topics by words in their name', async () => {
      const { lite } = await json(
        await apiCall(bob, 'search-groups', {
          term: 'politics us',
          limit: 10,
          type: 'lite',
        })
      )
      expect(lite.map((g: { id: string }) => g.id)).toEqual(['g-pol'])
      const all = await json(
        await apiCall(bob, 'search-groups', {
          term: '',
          limit: 10,
          type: 'lite',
        })
      )
      // Topics the User is in count double.
      expect(all.lite.map((g: { id: string }) => g.id)).toEqual(['g-econ', 'g-pol'])
      const full = await json(await apiCall(bob, 'search-groups', { term: 'eco', limit: 10 }))
      expect(full.full).toEqual([expect.objectContaining({ id: 'g-econ', name: 'Economics' })])
    })

    it("finds only a User's own Topics", async () => {
      const { lite } = await json(
        await apiCall(bob, 'search-my-groups', {
          term: '',
          limit: 10,
          type: 'lite',
        })
      )
      expect(lite.map((g: { id: string }) => g.id)).toEqual(['g-econ'])
      const forCarol = await json(
        await apiCall(carol, 'search-my-groups', {
          term: '',
          limit: 10,
          type: 'lite',
        })
      )
      expect(forCarol.lite).toEqual([])
    })
  })

  describe('positions', () => {
    it("finds a Market's holders by username", async () => {
      await seedMetric(alice, 'fed')
      await seedMetric(bob, 'fed')
      const found = await json(
        await apiCall(bob, 'search-contract-positions', {
          term: 'ali',
          contractId: 'fed',
        })
      )
      expect(found).toEqual([
        expect.objectContaining({
          id: alice.id,
          username: 'alice',
          isBot: false,
        }),
      ])
      const everyone = await json(
        await apiCall(bob, 'search-contract-positions', {
          term: '',
          contractId: 'fed',
        })
      )
      expect(everyone).toHaveLength(2)
      // Alice's Markets carry the name "Alice Smith"; she has no other.
      expect(
        await json(
          await apiCall(bob, 'search-contract-positions', {
            term: 'smith',
            contractId: 'fed',
          })
        )
      ).toEqual([])
    })
  })
})
