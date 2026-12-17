import { describe, expect, it } from 'vitest'

import type { Bet } from 'common/bet'
import type { CommentWithTotalReplies } from 'common/comment'
import type { Contract } from 'common/contract'
import {
  activityItems,
  activityRequest,
  broadcastItemKeys,
  broadcastNeedsCheck,
  contractsById,
  groupByMarket,
  mergePages,
  newItemKeys,
  type ActivityPage,
} from './club-activity'

const market = (id: string, extra: Partial<Contract> = {}) =>
  ({ id, createdTime: 0, creatorId: 'creator', ...extra }) as Contract
const bet = (id: string, contractId: string, createdTime: number, extra: Partial<Bet> = {}) =>
  ({ id, contractId, createdTime, userId: 'u', amount: 10, ...extra }) as Bet
const comment = (id: string, contractId: string, createdTime: number) =>
  ({ id, contractId, createdTime, userId: 'u' }) as CommentWithTotalReplies

const page = (extra: Partial<ActivityPage> = {}): ActivityPage => ({
  bets: [],
  comments: [],
  newContracts: [],
  relatedContracts: [],
  resolvedContracts: [],
  answerTexts: {},
  hasMore: false,
  ...extra,
})

describe('groupByMarket', () => {
  it('puts the market with the newest item first, newest item first within it', () => {
    const loaded = page({
      bets: [bet('b1', 'm1', 10), bet('b2', 'm2', 30), bet('b3', 'm1', 40)],
      comments: [comment('c1', 'm2', 20)],
      newContracts: [market('m2', { createdTime: 5 })],
      relatedContracts: [market('m1')],
      resolvedContracts: [market('m3', { resolutionTime: 35, resolution: 'YES' })],
    })
    const groups = groupByMarket(activityItems(loaded), contractsById(loaded))
    expect(groups.map((g) => [g.contract.id, g.items.map((i) => i.key)])).toEqual([
      ['m1', ['bet-b3', 'bet-b1']],
      ['m3', ['result-m3-35']],
      ['m2', ['bet-b2', 'comment-c1', 'market-m2']],
    ])
  })

  it('leaves out items on markets the page doesn’t know', () => {
    const loaded = page({ bets: [bet('b1', 'gone', 10)] })
    expect(groupByMarket(activityItems(loaded), contractsById(loaded))).toEqual([])
  })
})

describe('mergePages', () => {
  it('adds a later page, keeping each row once and its hasMore', () => {
    const first = page({ bets: [bet('b1', 'm1', 10)], answerTexts: { a: 'A' }, hasMore: true })
    const next = page({
      bets: [bet('b1', 'm1', 10), bet('b2', 'm1', 5)],
      answerTexts: { b: 'B' },
    })
    const merged = mergePages(first, next)
    expect(merged.bets.map((b) => b.id)).toEqual(['b1', 'b2'])
    expect(merged.answerTexts).toEqual({ a: 'A', b: 'B' })
    expect(merged.hasMore).toBe(false)
    expect(mergePages(undefined, next)).toBe(next)
  })
})

describe('broadcastItemKeys', () => {
  const all = {
    types: ['bets', 'comments', 'markets', 'results'] as const,
    blockedUserIds: [],
    blockedContractIds: [],
  }
  const scope = { ...all, types: [...all.types] }

  it('counts bets a Member would see, and not API, redemption or tiny bets', () => {
    const bets = [
      bet('b1', 'm1', 1),
      bet('api', 'm1', 1, { isApi: true }),
      bet('redeem', 'm1', 1, { isRedemption: true }),
      bet('tiny', 'm1', 1, { amount: 0.5 }),
      bet('sold', 'm1', 1, { amount: -20 }),
      bet('blocked', 'm1', 1, { userId: 'pest' }),
    ]
    expect(
      broadcastItemKeys('global/new-bet', { bets }, { ...scope, blockedUserIds: ['pest'] })
    ).toEqual(['bet-b1', 'bet-sold'])
    expect(
      broadcastItemKeys('global/new-bet', { bets }, { ...scope, types: ['comments'] })
    ).toEqual([])
  })

  it('counts only the listed markets when scoped', () => {
    const scoped = { ...scope, contractIds: new Set(['m1']) }
    expect(
      broadcastItemKeys('global/new-comment', { comment: comment('c1', 'm1', 1) }, scoped)
    ).toEqual(['comment-c1'])
    expect(
      broadcastItemKeys('global/new-comment', { comment: comment('c2', 'm2', 1) }, scoped)
    ).toEqual([])
  })

  it('counts new markets, scoped to the Member’s own when following', () => {
    const mine = { contract: market('m1', { creatorId: 'me' }) }
    const theirs = { contract: market('m2') }
    expect(broadcastItemKeys('global/new-contract', theirs, scope)).toEqual(['market-m2'])
    const following = { ...scope, contractIds: new Set<string>(), followerId: 'me' }
    expect(broadcastItemKeys('global/new-contract', mine, following)).toEqual(['market-m1'])
    expect(broadcastItemKeys('global/new-contract', theirs, following)).toEqual([])
  })

  it('counts a result only once the market resolves', () => {
    const resolved = { contract: { id: 'm1', resolution: 'NO', resolutionTime: 5 } }
    expect(broadcastItemKeys('global/updated-contract', resolved, scope)).toEqual(['result-m1-5'])
    const moved = { contract: { id: 'm1', prob: 0.4 } }
    expect(broadcastItemKeys('global/updated-contract', moved, scope)).toEqual([])
  })
})

describe('broadcastNeedsCheck', () => {
  const scope = {
    types: ['bets', 'comments', 'markets', 'results'] as ('bets' | 'comments' | 'markets' | 'results')[],
    blockedUserIds: ['pest'],
    blockedContractIds: [],
  }

  it('asks the server about markets a scoped page doesn’t list', () => {
    const topic = { ...scope, contractIds: new Set(['m1']) }
    const on = (contractId: string, userId = 'u') => ({
      bets: [bet('b', contractId, 1, { userId })],
    })
    expect(broadcastNeedsCheck('global/new-bet', on('m1'), topic)).toBe(false)
    expect(broadcastNeedsCheck('global/new-bet', on('m2'), topic)).toBe(true)
    // Nothing the page would show anyway: a blocked Member's bet.
    expect(broadcastNeedsCheck('global/new-bet', on('m2', 'pest'), topic)).toBe(false)
    // A new market in a topic, or by someone the Member doesn't follow.
    expect(broadcastNeedsCheck('global/new-contract', { contract: market('m3') }, topic)).toBe(
      true
    )
    // Unscoped, every item already counts.
    expect(broadcastNeedsCheck('global/new-bet', on('m2'), scope)).toBe(false)
  })
})

describe('newItemKeys', () => {
  it('counts the fresh page’s items the page doesn’t show, on markets it knows', () => {
    const fresh = page({
      bets: [bet('b1', 'm1', 10), bet('b2', 'm1', 20), bet('b3', 'gone', 30)],
      relatedContracts: [market('m1')],
      resolvedContracts: [market('m1', { resolution: 'YES', resolutionTime: 40 })],
    })
    expect(newItemKeys(fresh, new Set(['bet-b1', 'result-m1-10']))).toEqual([
      'bet-b2',
      'result-m1-40',
    ])
  })
})

describe('activityRequest', () => {
  it('reads about 30 items a page, the filter’s types and the topic', () => {
    const blocked = { blockedUserIds: [], blockedGroupSlugs: [], blockedContractIds: [] }
    expect(activityRequest({ filter: 'all', following: false, ...blocked })).toMatchObject({
      limit: 8,
      types: ['bets', 'comments', 'markets', 'results'],
      onlyFollowedContracts: false,
    })
    const results = activityRequest({
      filter: 'results',
      following: true,
      topicId: 't1',
      userId: 'me',
      ...blocked,
    })
    expect(results).toMatchObject({
      limit: 30,
      types: ['results'],
      onlyFollowedContracts: true,
      userId: 'me',
      topicIds: ['t1'],
    })
  })
})
