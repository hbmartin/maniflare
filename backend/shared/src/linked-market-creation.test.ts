// Creating a Market linked to another through the real handler, on the D1
// schema in a strict transaction: the parent is checked before any mana
// moves, the child inherits its deadline, and the child, its ante and its
// link are written once, in one batch.
jest.mock('api/helpers/rate-limit', () => ({
  onlyUsersWhoCanPerformAction: (_action: string, handler: unknown) => handler,
}))
jest.mock('api/helpers/on-create-market', () => ({}))
jest.mock('shared/utils', () => ({
  ...jest.requireActual('shared/utils'),
  isProd: () => false,
}))
jest.mock('shared/supabase/init', () => ({
  ...jest.requireActual('shared/supabase/init'),
  createSupabaseDirectClient: jest.fn(),
}))
jest.mock('shared/websockets/helpers', () => ({
  ...jest.requireActual('shared/websockets/helpers'),
  broadcastNewContract: jest.fn(),
}))

import { createMarketHelper } from 'api/create-market'
import { AuthedUser } from 'api/helpers/endpoint'
import { DEV_HOUSE_LIQUIDITY_PROVIDER_ID } from 'common/antes'
import { createMarketProps } from 'common/api/market-types'
import { ValidatedAPIParams } from 'common/api/schema'
import { FREE_MARKET_USER_ID, MINIMUM_BOUNTY } from 'common/economy'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { sqliteAvailable, testDatabase, TestDatabase } from 'shared/test/d1'
import { balanceOf, seedMarket, seedUser } from 'shared/test/market-fixtures'

const describeSqlite = sqliteAvailable ? describe : describe.skip

const NOW = Date.parse('2026-10-15T00:00:00Z')
const parentCloseTime = NOW + 60_000
const fallbackCloseTime = NOW + 7 * 24 * 60 * 60_000
const auth = { uid: 'alice' } as AuthedUser
const body: ValidatedAPIParams<'market'> = {
  question: 'Will the linked event happen?',
  outcomeType: 'BINARY',
  visibility: 'public',
  liquidityTier: 100,
  linkedToContractId: 'game',
  idempotencyKey: 'child12345',
}

let t: TestDatabase
beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(Date, 'now').mockReturnValue(NOW)
  if (!sqliteAvailable) return
  t = testDatabase()
  jest.mocked(createSupabaseDirectClient).mockReturnValue(t.db)
  seedUser(t, 'alice', 10_000, { name: 'Alice' })
  seedUser(t, DEV_HOUSE_LIQUIDITY_PROVIDER_ID, 10_000)
  seedUser(t, FREE_MARKET_USER_ID, 0)
  seedParent()
})
afterEach(() => jest.restoreAllMocks())

const seedParent = (data: Record<string, unknown> = {}, id = 'game') =>
  seedMarket(t, {
    id,
    creatorId: 'alice',
    mechanism: 'cpmm-1',
    outcomeType: 'BINARY',
    pool: { YES: 100, NO: 100 },
    p: 0.5,
    closeTime: parentCloseTime,
    createdTime: NOW - 1000,
    ...data,
  })
const setParent = (data: Record<string, unknown>) => {
  t.sqlite.exec(`delete from contracts where id = 'game'`)
  seedParent(data)
}

const markets = () =>
  t
    .query<{ id: string }>(`select id from contracts where id != 'game'`)
    .map((r) => r.id)
const links = () =>
  t.query<{ child_contract_id: string; parent_contract_id: string }>(
    `select child_contract_id, parent_contract_id from market_links`
  )
const antes = () =>
  t.query<{ from_id: string; amount: number }>(
    `select from_id, amount from txns`
  )
const expectNothingWritten = () => {
  expect(markets()).toEqual([])
  expect(links()).toEqual([])
  expect(antes()).toEqual([])
  expect(balanceOf(t, 'alice')).toBe(10_000)
}

describeSqlite('a linked Market', () => {
  it('is written with its ante and its link, once', async () => {
    const { contract } = await createMarketHelper(body, auth)
    expect(markets()).toEqual([contract.id])
    expect(links()).toEqual([
      { child_contract_id: contract.id, parent_contract_id: 'game' },
    ])
    expect(antes()).toEqual([{ from_id: 'alice', amount: 100 }])
    expect(balanceOf(t, 'alice')).toBe(10_000 - 100)

    // A retry finds the Market it made, whatever has become of the parent
    // since, and charges nothing.
    setParent({ resolution: 'YES', resolutionTime: NOW })
    await expect(
      createMarketHelper({ ...body, closeTime: NOW - 1 }, auth)
    ).rejects.toMatchObject({
      code: 400,
      message: expect.stringContaining(`/alice/${contract.slug}`),
    })
    expect(markets()).toEqual([contract.id])
    expect(antes()).toHaveLength(1)
    expect(balanceOf(t, 'alice')).toBe(10_000 - 100)
  })

  it.each([
    ['closed', { closeTime: NOW }],
    ['resolved', { resolution: 'YES', resolutionTime: NOW - 1 }],
    ['unlisted', { visibility: 'unlisted' }],
    ['deleted', { deleted: true }],
  ])(
    'is refused under a parent that is %s, before any writes',
    async (_name, change) => {
      setParent(change)
      await expect(createMarketHelper(body, auth)).rejects.toMatchObject({
        code: 400,
      })
      expectNothingWritten()
    }
  )

  it('is refused under a parent that is itself linked to another, before any writes', async () => {
    seedParent({}, 'other')
    t.insert('market_links', {
      child_contract_id: 'game',
      parent_contract_id: 'other',
      relation: 'related',
      created_by: 'alice',
    })
    await expect(createMarketHelper(body, auth)).rejects.toMatchObject({
      code: 400,
      message: expect.stringContaining('Link to that one instead'),
    })
    expect(markets()).toEqual(['other'])
    expect(antes()).toEqual([])
  })

  it('charges the house the ante of a free linked market', async () => {
    await createMarketHelper(body, { uid: FREE_MARKET_USER_ID } as AuthedUser)
    expect(antes()).toEqual([
      { from_id: DEV_HOUSE_LIQUIDITY_PROVIDER_ID, amount: 100 },
    ])
    expect(balanceOf(t, DEV_HOUSE_LIQUIDITY_PROVIDER_ID)).toBe(10_000 - 100)
    expect(balanceOf(t, FREE_MARKET_USER_ID)).toBe(0)
  })

  it("takes the parent's deadline unless the creator supplied one", async () => {
    expect((await createMarketHelper(body, auth)).contract.closeTime).toBe(
      parentCloseTime
    )
    const explicit = parentCloseTime + 60_000
    expect(
      (
        await createMarketHelper(
          { ...body, idempotencyKey: 'child23456', closeTime: explicit },
          auth
        )
      ).contract.closeTime
    ).toBe(explicit)
  })

  it('keeps an inferred ordinary deadline when the parent has no close time', async () => {
    setParent({ closeTime: undefined })
    expect((await createMarketHelper(body, auth)).contract.closeTime).toBe(
      fallbackCloseTime
    )
  })

  it('keeps no deadline on a poll whose parent has none, rather than an ordinary one', async () => {
    setParent({ closeTime: undefined })
    const { contract } = await createMarketHelper(
      { ...body, outcomeType: 'POLL', answers: ['Yes', 'No'] },
      auth
    )
    expect(contract.closeTime).toBeUndefined()
  })

  it.each([undefined, false, true])(
    'supports explicit poll Never without changing omitted/false defaults (%s)',
    async (neverCloses) => {
      const { contract } = await createMarketHelper(
        { ...body, outcomeType: 'POLL', answers: ['Yes', 'No'], neverCloses },
        auth
      )
      expect(contract.closeTime).toBe(neverCloses ? undefined : parentCloseTime)
    }
  )

  it.each([
    { ...body, neverCloses: true },
    {
      ...body,
      outcomeType: 'POLL' as const,
      answers: ['Yes', 'No'],
      neverCloses: true,
      closeTime: parentCloseTime,
    },
  ])(
    'refuses invalid Never requests even for direct helper callers',
    async (request) => {
      await expect(createMarketHelper(request, auth)).rejects.toMatchObject({
        code: 400,
      })
      expectNothingWritten()
    }
  )

  it('is refused, before inserts or ante movement, where moderation makes the child unlisted', async () => {
    t.sqlite.exec(
      `update users set name = 'Rima Akter',
        data = json_set(data, '$.name', 'Rima Akter') where id = 'alice'`
    )
    await expect(createMarketHelper(body, auth)).rejects.toMatchObject({
      code: 400,
      message: 'Only public markets can be linked to another market.',
    })
    expectNothingWritten()
  })
})

describeSqlite.each(['STONK', 'BOUNTIED_QUESTION'] as const)(
  '%s native close-time behavior',
  (outcomeType) => {
    const request = () =>
      createMarketProps.parse({
        ...body,
        outcomeType,
        totalBounty: MINIMUM_BOUNTY,
      })

    it('keeps no close time when created without a parent', async () => {
      const { contract } = await createMarketHelper(
        { ...request(), linkedToContractId: undefined },
        auth
      )
      expect(contract.closeTime).toBeUndefined()
    })

    it("does not inherit the parent's deadline, and is charged its own ante once", async () => {
      const { contract } = await createMarketHelper(request(), auth)
      expect(contract.closeTime).toBeUndefined()
      expect(links()).toEqual([
        { child_contract_id: contract.id, parent_contract_id: 'game' },
      ])
      const ante = outcomeType === 'BOUNTIED_QUESTION' ? MINIMUM_BOUNTY : 100
      expect(antes()).toEqual([{ from_id: 'alice', amount: ante }])
      expect(balanceOf(t, 'alice')).toBe(10_000 - ante)
    })

    it('preserves an explicitly supplied deadline', async () => {
      const explicitCloseTime = parentCloseTime + 120_000
      const { contract } = await createMarketHelper(
        { ...request(), closeTime: explicitCloseTime },
        auth
      )
      expect(contract.closeTime).toBe(explicitCloseTime)
    })
  }
)
