import { describe, it, expect, beforeAll, vi } from 'vitest'

import { getBalanceChanges } from 'api/get-balance-changes'
import { AnyBalanceChangeType } from 'common/balance-change'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase } from 'shared/test/d1'

vi.mock('shared/supabase/init', async (importOriginal) => ({
  ...(await importOriginal<typeof import('shared/supabase/init')>()),
  createSupabaseDirectClient: vi.fn(),
}))
vi.mock('shared/websockets/helpers', () => ({}))

const describeSqlite = sqliteAvailable ? describe : describe.skip

type Props = {
  userId: string
  after: number
  before?: number
  limit: number
  offset: number
  changeType?: string
}
const page = (props: Props, viewer = props.userId) =>
  getBalanceChanges(
    props as never,
    { uid: viewer, role: null, creds: { kind: 'session' } },
    new Request('http://test')
  ) as Promise<{ changes: AnyBalanceChangeType[]; balance: number | null }>
const handler = async (props: Props, viewer = props.userId) => (await page(props, viewer)).changes

const ME = 'me'
const BALANCE = 1234.5
const T0 = Date.parse('2026-06-01T00:00:00Z')
const MARKET_CREATED = T0 - 10 * 24 * 60 * 60 * 1000

// The handler runs its own SQL on the migrated schema.
let insert: ReturnType<typeof testDatabase>['insert']

// Every event gets its own minute, so the expected order has no ties.
let minute = 0
const nextTime = () => T0 + ++minute * 60_000

const keysOf = (changes: AnyBalanceChangeType[]) => changes.map((c) => c.key)

if (sqliteAvailable)
  beforeAll(async () => {
    const database = testDatabase()
    insert = database.insert
    vi.mocked(createSupabaseDirectClient).mockReturnValue(database.db)

    insert('users', [
      { id: ME, username: ME, data: {}, balance: BALANCE },
      { id: 'friend', username: 'friend', data: {} },
      { id: 'other', username: 'other', data: {} },
    ])

    const market = (
      id: string,
      mechanism: string,
      visibility: string,
      extra: Record<string, unknown> = {}
    ) =>
      insert('contracts', {
        id,
        data: {
          id,
          mechanism,
          visibility,
          question: `Question ${id}`,
          slug: id,
          creatorUsername: 'creator',
          createdTime: MARKET_CREATED,
          token: 'MANA',
          ...extra,
        },
        importance_score: 0,
      })
    await market('mc', 'cpmm-multi-2', 'public')
    await market('bin', 'cpmm-1', 'public')
    await market('hidden-mc', 'cpmm-multi-2', 'unlisted')
    for (const [id, contractId, index] of [
      ['mc-a0', 'mc', 0],
      ['mc-a1', 'mc', 1],
      ['mc-a2', 'mc', 2],
      ['hidden-a0', 'hidden-mc', 0],
    ] as const) {
      await insert('answers', {
        id,
        contract_id: contractId,
        index,
        text: `Answer ${id}`,
        created_time: MARKET_CREATED,
      })
    }

    const txn = (
      id: string,
      from: [string, string],
      to: [string, string],
      category: string,
      data: Record<string, unknown> = {}
    ) =>
      insert('txns', {
        id,
        amount: 10,
        category,
        created_time: nextTime(),
        data,
        from_id: from[0],
        from_type: from[1],
        to_id: to[0],
        to_type: to[1],
      })

    const liquidity = (id: string, data: Record<string, unknown>) =>
      insert('contract_liquidity', {
        contract_id: (data.contractId as string | undefined) ?? 'mc',
        liquidity_id: id,
        data: { id, userId: ME, amount: 25, createdTime: nextTime(), ...data },
      })

    const bet = (id: string, contractId: string, data: Record<string, unknown>) => {
      const createdTime = nextTime()
      return insert('contract_bets', {
        bet_id: id,
        contract_id: contractId,
        data: {
          id,
          userId: ME,
          contractId,
          createdTime,
          amount: 10,
          shares: 20,
          outcome: 'YES',
          isRedemption: false,
          ...data,
        },
        created_time: createdTime,
        updated_time: createdTime,
      })
    }

    // Interleave the three sources over time.
    for (let round = 0; round < 6; round++) {
      await txn(`in-${round}`, ['friend', 'USER'], [ME, 'USER'], 'MANA_PAYMENT')
      await liquidity(`liq-${round}`, { contractId: 'mc', answerId: 'mc-a1' })
      await bet(`buy-${round}`, 'bin', {})
      await txn(`out-${round}`, [ME, 'USER'], ['friend', 'USER'], 'MANA_PAYMENT')
      await txn(`streak-${round}`, ['BANK', 'BANK'], [ME, 'USER'], 'BETTING_STREAK_BONUS')
      await bet(`answer-buy-${round}`, 'mc', { answerId: 'mc-a2' })
      await txn(`payout-${round}`, ['bin', 'CONTRACT'], [ME, 'USER'], 'CONTRACT_RESOLUTION_PAYOUT')
      await liquidity(`hidden-liq-${round}`, {
        contractId: 'hidden-mc',
        answerId: 'hidden-a0',
      })
      await txn(`subsidy-${round}`, [ME, 'USER'], ['mc', 'CONTRACT'], 'ADD_SUBSIDY', {
        data: { answerId: 'mc-a0' },
      })
      // Rows the log never shows.
      await liquidity(`no-contract-id-${round}`, {
        contractId: undefined,
        answerId: 'mc-a0',
      })
      await liquidity(`gone-market-${round}`, {
        contractId: 'gone',
        answerId: 'x',
      })
      await liquidity(`market-level-${round}`, { contractId: 'mc' })
      // A row of amount 0 moves only LP shares.
      await liquidity(`shares-only-${round}`, {
        contractId: 'mc',
        answerId: 'mc-a0',
        amount: 0,
        shares: 12,
      })
      await liquidity(`someone-else-${round}`, {
        contractId: 'mc',
        answerId: 'mc-a0',
        userId: 'other',
      })
      await txn(`unrelated-${round}`, ['friend', 'USER'], ['other', 'USER'], 'MANA_PAYMENT')
    }
    await txn('self-transfer', [ME, 'USER'], [ME, 'USER'], 'MANA_PAYMENT')
    // The ante, already shown by its txn, sits within 100 ms of the market.
    await insert('contract_liquidity', {
      contract_id: 'mc',
      liquidity_id: 'ante',
      data: {
        id: 'ante',
        userId: ME,
        contractId: 'mc',
        answerId: 'mc-a0',
        amount: 100,
        createdTime: MARKET_CREATED + 50,
      },
    })
    // Two redemptions in a row: the first is folded into the second. (A
    // zero-amount redemption on its own is hidden too.)
    await bet('redeem-1', 'bin', { isRedemption: true, amount: 0, shares: -5 })
    await bet('redeem-2', 'bin', { isRedemption: true, amount: -5, shares: -5 })
    // A limit order shows one row per fill, at the fill's time.
    const fills = [
      { timestamp: nextTime(), amount: 4 },
      { timestamp: nextTime(), amount: 6 },
    ]
    await bet('limit', 'bin', { limitProb: 0.4, fills })

    // Thirty txns in one millisecond, then two more in another, the later one
    // with the smaller id. The log shows a millisecond's txns in the order they
    // were written.
    const instant = nextTime()
    for (let i = 0; i < 30; i++) {
      await insert('txns', {
        id: `tie-${String(i).padStart(2, '0')}`,
        amount: 1,
        category: 'MANA_PAYMENT',
        created_time: instant,
        data: {},
        from_id: 'friend',
        from_type: 'USER',
        to_id: ME,
        to_type: 'USER',
      })
    }
    const millisecond = nextTime()
    for (const id of ['sub-ms-z-earlier', 'sub-ms-a-later']) {
      insert('txns', {
        id,
        amount: 1,
        category: 'MANA_PAYMENT',
        created_time: millisecond,
        data: {},
        from_id: ME,
        from_type: 'USER',
        to_id: 'friend',
        to_type: 'USER',
      })
    }

    // A market created last, so its ante is the user's newest liquidity row.
    const lateCreated = nextTime()
    await market('late-mc', 'cpmm-multi-2', 'public', {
      createdTime: lateCreated,
    })
    await insert('contract_liquidity', {
      contract_id: 'late-mc',
      liquidity_id: 'late-ante',
      data: {
        id: 'late-ante',
        userId: ME,
        contractId: 'late-mc',
        answerId: 'late-a0',
        amount: 100,
        createdTime: lateCreated + 30,
      },
    })

    // A user with only liquidity rows, the newest of them an ante: a one-row
    // page must skip it and show the older provision.
    await liquidity('subsidizer-older', {
      userId: 'subsidizer',
      contractId: 'mc',
      answerId: 'mc-a1',
      createdTime: lateCreated - 60_000,
    })
    await liquidity('subsidizer-ante', {
      userId: 'subsidizer',
      contractId: 'late-mc',
      answerId: 'late-a0',
      createdTime: lateCreated + 40,
    })

    // Market times as the ante check reads them in JS: a JSON null is 0 and a
    // missing one is NaN. The 'early' user's rows sit at 25-75 ms after 1970.
    await market('null-time', 'cpmm-multi-2', 'public', { createdTime: null })
    await market('ancient', 'cpmm-multi-2', 'public', { createdTime: -1000 })
    await insert('contracts', {
      id: 'no-time',
      data: {
        id: 'no-time',
        mechanism: 'cpmm-multi-2',
        visibility: 'public',
        token: 'MANA',
      },
      importance_score: 0,
    })
    for (const [id, contractId, createdTime] of [
      ['early-null', 'null-time', 50],
      ['early-missing', 'no-time', 75],
      ['early-ancient', 'ancient', 25],
    ] as const) {
      await liquidity(id, {
        userId: 'early',
        contractId,
        answerId: 'a',
        createdTime,
      })
    }

    // liquidity_id is unique only per market: thirty markets, one provision
    // each, all with the same liquidity_id and the same time.
    const tiedTime = nextTime()
    for (let i = 0; i < 30; i++) {
      const contractId = `tied-mc-${String(i).padStart(2, '0')}`
      await market(contractId, 'cpmm-multi-2', 'public')
      await insert('contract_liquidity', {
        contract_id: contractId,
        liquidity_id: 'shared',
        data: {
          id: `tied-liq-${String(i).padStart(2, '0')}`,
          userId: 'tied',
          contractId,
          answerId: 'a',
          amount: 5,
          createdTime: tiedTime,
        },
      })
    }
  })

const fullLog = (props: Omit<Props, 'limit' | 'offset'>) =>
  handler({ ...props, limit: 1000, offset: 0 })

describeSqlite('get-balance-changes', () => {
  it('shows each of the user changes once, newest first', async () => {
    const full = await fullLog({ userId: ME, after: 0 })
    const keys = keysOf(full)

    expect(new Set(keys).size).toBe(keys.length)
    expect(keys.filter((k) => k === 'self-transfer')).toHaveLength(1)
    for (let round = 0; round < 6; round++) {
      for (const k of [
        'in',
        'out',
        'streak',
        'payout',
        'subsidy',
        'liq',
        'hidden-liq',
        'buy',
        'answer-buy',
      ])
        expect(keys).toContain(`${k}-${round}`)
      for (const k of [
        'no-contract-id',
        'gone-market',
        'market-level',
        'shares-only',
        'someone-else',
        'unrelated',
      ])
        expect(keys).not.toContain(`${k}-${round}`)
    }
    expect(keys).not.toContain('ante')
    expect(keys).not.toContain('late-ante')
    expect(keys).not.toContain('redeem-1')
    expect(keys).toContain('redeem-2')
    expect(keys.filter((k) => k.startsWith('limit-'))).toHaveLength(2)

    const times = full.map((c) => c.createdTime)
    expect(times).toEqual([...times].sort((a, b) => b - a))
  })

  it('names answers in the owner’s history and hides unlisted activity from others', async () => {
    const full = await fullLog({ userId: ME, after: 0 })
    const byKey = new Map(full.map((c) => [c.key, c]))
    expect(byKey.get('liq-0')).toMatchObject({
      type: 'ADD_SUBSIDY',
      answerText: 'Answer mc-a1',
      contract: { question: 'Question mc', slug: 'mc' },
    })
    expect(byKey.get('hidden-liq-0')).toMatchObject({
      answerText: 'Answer hidden-a0',
      contract: { question: 'Question hidden-mc', slug: 'hidden-mc' },
    })
    const observer = await handler({ userId: ME, after: 0, limit: 1000, offset: 0 }, 'friend')
    expect(keysOf(observer)).not.toContain('hidden-liq-0')
    // Others go by their username alone.
    expect(byKey.get('in-0')).toMatchObject({ user: { username: 'friend' } })
    expect(Object.keys((byKey.get('in-0') as { user: object }).user)).toEqual(['username'])
    expect(byKey.get('payout-0')).toMatchObject({
      contract: { question: 'Question bin' },
    })
  })

  // Each source now reads only its newest offset + limit rows, so every page
  // must equal the same slice of the full log.
  it.each([
    ['everything', {}],
    ['subsidies', { changeType: 'ADD_SUBSIDY' }],
    ['one txn category', { changeType: 'MANA_PAYMENT' }],
    ['one bet type', { changeType: 'create_bet' }],
  ])('pages %s exactly as the full log', async (_name, filter) => {
    const full = await fullLog({ userId: ME, after: 0, ...filter })
    expect(full.length).toBeGreaterThan(0)
    for (const limit of [1, 2, 3, 7, 50]) {
      for (const offset of [0, 1, 2, 5, 13, full.length - 1, full.length]) {
        const page = await handler({
          userId: ME,
          after: 0,
          limit,
          offset,
          ...filter,
        })
        expect(keysOf(page)).toEqual(keysOf(full.slice(offset, offset + limit)))
        expect(page).toEqual(full.slice(offset, offset + limit))
      }
    }
  })

  it('anchors each page’s running balances on the Balance read with it', async () => {
    const full = await fullLog({ userId: ME, after: 0 })
    for (const offset of [0, 1, 7, full.length - 1]) {
      const { balance } = await page({ userId: ME, after: 0, limit: 5, offset })
      // The Balance now, less every change newer than the page.
      const newer = full.slice(0, offset).reduce((sum, c) => sum + c.amount, 0)
      expect(balance).toBeCloseTo(BALANCE - newer)
    }
    // A page that doesn't follow on from the present can't say.
    expect((await page({ userId: ME, after: 0, before: T0, limit: 5, offset: 0 })).balance).toBe(
      null
    )
    expect(
      (await page({ userId: ME, after: 0, limit: 5, offset: 0, changeType: 'MANA_PAYMENT' }))
        .balance
    ).toBe(null)
  })

  it('pages a date window exactly as the full window', async () => {
    const window = {
      userId: ME,
      after: T0 + 20 * 60_000,
      before: T0 + 80 * 60_000,
    }
    const full = await fullLog(window)
    expect(full.length).toBeGreaterThan(10)
    for (const c of full) {
      expect(c.createdTime).toBeGreaterThanOrEqual(window.after)
      expect(c.createdTime).toBeLessThan(window.before)
    }
    for (const limit of [1, 4, 9]) {
      for (const offset of [0, 3, 8]) {
        const page = await handler({ ...window, limit, offset })
        expect(page).toEqual(full.slice(offset, offset + limit))
      }
    }
  })

  it("keeps a millisecond's txns oldest first, the same on every page", async () => {
    for (const filter of [{}, { changeType: 'MANA_PAYMENT' }]) {
      const full = await fullLog({ userId: ME, after: 0, ...filter })
      const keys = keysOf(full)
      expect(keys.indexOf('sub-ms-z-earlier')).toBeLessThan(keys.indexOf('sub-ms-a-later'))
      const ties = keys.filter((k) => k.startsWith('tie-'))
      expect(ties).toHaveLength(30)
      expect(ties).toEqual([...ties].sort())

      // One row per page, all the way down: every row once, in order.
      const walked: string[] = []
      for (let offset = 0; offset < full.length; offset++) {
        const page = await handler({
          userId: ME,
          after: 0,
          limit: 1,
          offset,
          ...filter,
        })
        walked.push(...keysOf(page))
      }
      expect(walked).toEqual(keys)
    }
  })

  it('treats an empty changeType as no filter', async () => {
    const all = await fullLog({ userId: ME, after: 0 })
    await expect(fullLog({ userId: ME, after: 0, changeType: '' })).resolves.toEqual(all)
    await expect(
      handler({ userId: ME, after: 0, changeType: '', limit: 3, offset: 4 })
    ).resolves.toEqual(all.slice(4, 7))
  })

  it('pages liquidity rows that share a time and liquidity_id', async () => {
    const full = await fullLog({ userId: 'tied', after: 0 })
    expect(new Set(keysOf(full)).size).toBe(30)
    const walked: string[] = []
    for (let offset = 0; offset < 30; offset++) {
      const page = await handler({ userId: 'tied', after: 0, limit: 1, offset })
      walked.push(...keysOf(page))
    }
    expect(walked).toEqual(keysOf(full))
  })

  it('skips a newest ante without shortening the page', async () => {
    for (const changeType of [undefined, 'ADD_SUBSIDY']) {
      const page = await handler({
        userId: 'subsidizer',
        after: 0,
        limit: 1,
        offset: 0,
        changeType,
      })
      expect(keysOf(page)).toEqual(['subsidizer-older'])
    }
  })

  it('reads market times as JS does when skipping antes', async () => {
    const page = (offset: number) =>
      handler({
        userId: 'early',
        after: 0,
        limit: 1,
        offset,
        changeType: 'ADD_SUBSIDY',
      })
    // early-null (50 ms) is skipped: 50 - null is 50 in JS, under 100.
    expect(keysOf(await page(0))).toEqual(['early-missing'])
    expect(keysOf(await page(1))).toEqual(['early-ancient'])
    expect(await page(2)).toEqual([])
  })

  it('returns nothing for an offset past every row', async () => {
    const full = await fullLog({ userId: ME, after: 0 })
    for (const offset of [Infinity, 1e19, 2 ** 32 - 1, full.length + 1e6]) {
      for (const changeType of [undefined, 'MANA_PAYMENT']) {
        await expect(
          handler({ userId: ME, after: 0, limit: 10, offset, changeType })
        ).resolves.toEqual([])
      }
    }
  })
})
