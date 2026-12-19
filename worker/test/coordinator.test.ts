import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import type { Command, CoordinatorStub } from 'shared/coordinator/commands'
import type { Env } from 'shared/runtime/env'
import worker from '../api-only'
import { creatorOf, seedMarket } from './fixtures'
import { apiCall, captureLogs, json, member, operatorMember, ORIGIN, type Member } from './helpers'

// The write coordinator Durable Object: mana-moving endpoints run in it one
// at a time, and its errors come back to the Worker as data.

const coordinator = () =>
  env.COORDINATOR.get(env.COORDINATOR.idFromName('global')) as unknown as CoordinatorStub

const balanceOf = async (who: Member) =>
  (
    await env.DB.prepare(`select balance from users where id = ?`)
      .bind(who.id)
      .first<{ balance: number }>()
  )?.balance

beforeAll(captureLogs)

describe('write coordinator', () => {
  let operator: Member
  let alice: Member

  beforeAll(async () => {
    operator = await operatorMember()
    alice = await member('alice', { startingMana: 0 })
  })

  it('returns errors as data', async () => {
    expect(
      await coordinator().exec({
        name: 'endpoint',
        args: { name: 'me', props: {}, auth: undefined },
      })
    ).toMatchObject({ ok: false, code: 404 })
    expect(await coordinator().exec({ name: 'no-such-command', args: {} })).toEqual({
      ok: false,
      code: 500,
      message: 'Something went wrong.',
    })
  })

  it('dispatches only the mutations declared by the schema', async () => {
    await seedMarket(creatorOf(operator, 'Operator'), 'coordination-policy')
    const exec = vi.fn((command: Command) => coordinator().exec(command))
    const namespace = {
      idFromName: (name: string) => env.COORDINATOR.idFromName(name),
      get: () => ({ exec }),
    }
    const trackedEnv = new Proxy(env as unknown as Env, {
      get(target, key) {
        return key === 'COORDINATOR' ? namespace : Reflect.get(target, key)
      },
    })

    const post = async (path: string, props: Record<string, unknown>) => {
      const context = createExecutionContext()
      const result = await json(
        await worker.fetch(
          new Request(`${ORIGIN}/api/v0/${path}`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              cookie: operator.cookie,
            },
            body: JSON.stringify(props),
          }),
          trackedEnv,
          context
        )
      )
      await waitOnExecutionContext(context)
      return result
    }

    const bet = { contractId: 'coordination-policy', amount: 10 }
    expect(await post('bet', { ...bet, dryRun: true })).toMatchObject({
      betId: 'dry-run',
    })
    expect(exec).not.toHaveBeenCalled()

    // Every edit of a market, as its broadcast carries the market's revision.
    const update = 'market/coordination-policy/update'
    await post(update, { question: 'Edited question' })
    await post('bet', bet)
    await post('bet', { ...bet, dryRun: false })
    await post(update, { creatorBannedFromBetting: false })
    await post(update, { visibility: 'unlisted' })
    expect(exec.mock.calls.map(([command]) => command.args)).toEqual([
      expect.objectContaining({
        name: 'market/:contractId/update',
        props: expect.objectContaining({ question: 'Edited question' }),
      }),
      expect.objectContaining({ name: 'bet', props: { ...bet, outcome: 'YES' } }),
      expect.objectContaining({
        name: 'bet',
        props: { ...bet, outcome: 'YES', dryRun: false },
      }),
      expect.objectContaining({
        name: 'market/:contractId/update',
        props: expect.objectContaining({ creatorBannedFromBetting: false }),
      }),
      expect.objectContaining({
        name: 'market/:contractId/update',
        props: expect.objectContaining({ visibility: 'unlisted' }),
      }),
    ])
  })

  it('applies concurrent grants one at a time, losing none', async () => {
    const grants = Array.from({ length: 25 }, (_, i) => i + 1)
    const results = await Promise.all(
      grants.map((amount) => apiCall(operator, 'admin-grant-mana', { userId: alice.id, amount }))
    )
    for (const res of results) await json(res)
    expect(await balanceOf(alice)).toBe(25 * 13)
    const { n } = (await env.DB.prepare(
      `select count(*) as n from txns where to_id = ? and category = 'ADMIN_REWARD'`
    )
      .bind(alice.id)
      .first<{ n: number }>())!
    expect(n).toBe(25)
  })
})
