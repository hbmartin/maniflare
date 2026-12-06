import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'

import type { CoordinatorStub } from 'shared/coordinator/commands'
import {
  apiCall,
  captureLogs,
  json,
  member,
  operatorMember,
  type Member,
} from './helpers'

// The write coordinator Durable Object: mana-moving endpoints run in it one
// at a time, and its errors come back to the Worker as data.

const coordinator = () =>
  env.COORDINATOR.get(
    env.COORDINATOR.idFromName('global')
  ) as unknown as CoordinatorStub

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
    expect(
      await coordinator().exec({ name: 'no-such-command', args: {} })
    ).toEqual({ ok: false, code: 500, message: 'Something went wrong.' })
  })

  it('applies concurrent grants one at a time, losing none', async () => {
    const grants = Array.from({ length: 25 }, (_, i) => i + 1)
    const results = await Promise.all(
      grants.map((amount) =>
        apiCall(operator, 'admin-grant-mana', { userId: alice.id, amount })
      )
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
