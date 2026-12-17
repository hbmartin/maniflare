// @vitest-environment happy-dom

import assert from 'node:assert/strict'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, test, vi } from 'vitest'

import { APIRealtimeClient } from 'common/api/websocket-client'
import type { BinaryContract } from 'common/contract'
import type { ContractMetric } from 'common/contract-metric'
import { getNewContract } from 'common/new-contract'
import type { User } from 'common/user'
import { AuthContext } from 'web/lib/auth/auth-context'
import {
  SavedContractMetrics,
  SeededContractMetrics,
  useAllSavedContractMetrics,
  useSavedContractMetricsStatus,
} from 'web/hooks/use-saved-contract-metrics'
import {
  clearPersistentLocalState,
  flushPersistentLocalState,
  getPersistentLocalState,
} from 'web/lib/util/persistent-local'

const contract = getNewContract({
  id: 'saved-metrics',
  slug: 'saved-metrics',
  creator: { id: 'creator', username: 'creator', name: 'Creator' },
  question: 'Will it rain?',
  outcomeType: 'BINARY',
  initialProb: 50,
  ante: 100,
  token: 'MANA',
  visibility: 'public',
} as Parameters<typeof getNewContract>[0]) as BinaryContract

const userOf = (id: string) => ({ id, username: id, name: id }) as User

const positionOf = (userId: string, shares = 10) =>
  ({
    userId,
    contractId: contract.id,
    answerId: null,
    totalShares: { YES: shares, NO: 0 },
    totalSpent: { YES: 5, NO: 0 },
    invested: 5,
    payout: 5,
    profit: 0,
    profitPercent: 0,
    hasShares: true,
    hasYesShares: true,
    hasNoShares: false,
    maxSharesOutcome: 'YES',
    loan: 0,
    lastBetTime: 0,
  }) as unknown as ContractMetric

// Each account's positions request, answered when the test says.
let pending: Record<string, (metrics: ContractMetric[]) => void> = {}
let roots: Root[] = []
beforeEach(() => {
  clearPersistentLocalState()
  pending = {}
  vi.spyOn(APIRealtimeClient.prototype, 'subscribe').mockImplementation(async () => {})
  vi.spyOn(APIRealtimeClient.prototype, 'unsubscribe').mockImplementation(async () => {})
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = new URL(String(input), window.location.href)
    assert.match(url.pathname, /\/market\/saved-metrics\/positions$/)
    const userId = url.searchParams.get('userId') ?? ''
    if (userId === 'broken') return Response.json({ message: 'down' }, { status: 500 })
    const metrics = await new Promise<ContractMetric[]>((resolve) => {
      pending[userId] = resolve
    })
    return Response.json(metrics)
  })
})
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()))
  roots = []
})

function SavedMetrics(props: { seen: (ContractMetric[] | undefined)[] }) {
  props.seen.push(useAllSavedContractMetrics(contract))
  return null
}

function mount() {
  const host = document.createElement('div')
  const root = createRoot(host)
  roots.push(root)
  const seen: (ContractMetric[] | undefined)[] = []
  const render = (userId: string) =>
    act(() =>
      root.render(
        <AuthContext.Provider
          value={{
            user: userOf(userId),
            privateUser: undefined,
            authLoaded: true,
          }}
        >
          <SavedMetrics seen={seen} />
        </AuthContext.Provider>
      )
    )
  return { seen, render }
}

const answer = (userId: string, metrics: ContractMetric[]) =>
  act(async () => {
    pending[userId](metrics)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

const owners = (metrics: ContractMetric[] | undefined) => (metrics ?? []).map((m) => m.userId)

test("doesn't show one account's saved positions to the next", async () => {
  const alice = mount()
  alice.render('alice')
  await answer('alice', [positionOf('alice')])
  assert.deepEqual(owners(alice.seen.at(-1)), ['alice'])
  act(() => roots.pop()?.unmount())

  // Bob signs in on the same browser. His own request is still out.
  const bob = mount()
  bob.render('bob')
  assert.deepEqual(bob.seen.flatMap(owners), [])
  await answer('bob', [positionOf('bob')])
  assert.deepEqual(owners(bob.seen.at(-1)), ['bob'])
})

test('drops a positions response for the account that signed out', async () => {
  const { seen, render } = mount()
  render('alice')
  render('bob')
  await answer('bob', [positionOf('bob')])
  // Alice's request, sent before the switch, lands last.
  await answer('alice', [positionOf('alice')])

  assert.deepEqual(owners(seen.at(-1)), ['bob'])
  assert.ok(!seen.flatMap(owners).includes('alice'))
  flushPersistentLocalState()
  const stored = (key: string) =>
    owners(getPersistentLocalState<ContractMetric[]>(key) ?? undefined)
  assert.deepEqual(stored('contract-metrics-bob-saved-metrics-undefined-saved'), ['bob'])
  assert.deepEqual(stored('contract-metrics-alice-saved-metrics-undefined-saved'), [])
})

test('returning to an account discards the response from the previous visit', async () => {
  const { seen, render } = mount()
  render('alice')
  const firstAliceRequest = pending.alice
  render('bob')
  render('alice')
  await answer('alice', [positionOf('alice')])

  await act(async () => {
    firstAliceRequest([positionOf('alice', 1)])
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  assert.equal(seen.at(-1)?.[0]?.totalShares.YES, 10)
  flushPersistentLocalState()
  const saved = getPersistentLocalState<ContractMetric[]>(
    'contract-metrics-alice-saved-metrics-undefined-saved'
  )
  assert.equal(saved?.[0]?.totalShares.YES, 10)
})

function Status(props: { seen: SavedContractMetrics[]; seed?: SeededContractMetrics }) {
  props.seen.push(useSavedContractMetricsStatus(contract, undefined, props.seed))
  return null
}

function mountStatus(userId: string, seed?: SeededContractMetrics) {
  const root = createRoot(document.createElement('div'))
  roots.push(root)
  const seen: SavedContractMetrics[] = []
  act(() =>
    root.render(
      <AuthContext.Provider
        value={{ user: userOf(userId), privateUser: undefined, authLoaded: true }}
      >
        <Status seen={seen} seed={seed} />
      </AuthContext.Provider>
    )
  )
  return seen
}

test("the server's positions show on the first render, as this resolution's", async () => {
  const seed = {
    userId: 'alice',
    resolution: null,
    resolutionTime: null,
    metrics: [positionOf('alice', 7)],
  }
  const seen = mountStatus('alice', seed)
  assert.equal(seen[0].metrics?.[0]?.totalShares.YES, 7)
  assert.equal(seen[0].fresh, true)
  // The browser's read still lands, and replaces the seed.
  await answer('alice', [positionOf('alice', 8)])
  assert.equal(seen.at(-1)?.metrics?.[0]?.totalShares.YES, 8)
  assert.equal(seen.at(-1)?.fresh, true)
})

test("a seed for another Member, or a stored copy, isn't fresh until the read lands", async () => {
  const seen = mountStatus('alice', {
    userId: 'bob',
    resolution: null,
    resolutionTime: null,
    metrics: [positionOf('bob')],
  })
  assert.deepEqual(owners(seen[0].metrics), [])
  assert.equal(seen[0].fresh, false)
  await answer('alice', [])
  assert.equal(seen.at(-1)?.fresh, true)
  assert.deepEqual(seen.at(-1)?.metrics, [])
})

test("a seed read at another resolution's time isn't fresh, though the outcome matches", async () => {
  // Read while the market was resolved, before a reopen this tab never saw:
  // the outcome is the same as now, the resolution isn't.
  const seen = mountStatus('alice', {
    userId: 'alice',
    resolution: null,
    resolutionTime: 1_700_000_000_000,
    metrics: [positionOf('alice', 7)],
  })
  assert.equal(seen[0].fresh, false)
  await answer('alice', [positionOf('alice', 8)])
  assert.equal(seen.at(-1)?.fresh, true)
  assert.equal(seen.at(-1)?.metrics?.[0]?.totalShares.YES, 8)
})

test('a failed read says so, rather than reading as no bets', async () => {
  const seen = mountStatus('broken')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  const last = seen.at(-1)
  assert.equal(last?.fresh, false)
  assert.equal(last?.failed, true)
})
