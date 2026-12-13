import { describe, it, expect, beforeAll, vi } from 'vitest'

import { APIError } from 'common/api/utils'
import { getDb } from 'shared/runtime/db'
import { testDatabase } from 'shared/test/d1'
import { afterCommand, command, createRunner, execCommand } from './commands'
import { Mutex } from './mutex'

// The write coordinator's lock and commands, run locally: without a
// COORDINATOR binding, commands queue on an in-process lock, as they do in
// the Durable Object.

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))

describe('Mutex', () => {
  it('runs one function at a time, in arrival order', async () => {
    const mutex = new Mutex()
    const events: string[] = []
    const job = (name: string, ms: number) =>
      mutex.run(
        async () => {
          events.push(`start ${name}`)
          await tick(ms)
          events.push(`end ${name}`)
          return name
        },
        { timeoutMs: 1000, onTimeout: () => new Error('timeout') }
      )
    const results = await Promise.all([job('a', 15), job('b', 1), job('c', 5)])
    expect(results).toEqual(['a', 'b', 'c'])
    expect(events).toEqual([
      'start a',
      'end a',
      'start b',
      'end b',
      'start c',
      'end c',
    ])
  })

  it('gives up on a waiter past its timeout, which never runs', async () => {
    const mutex = new Mutex()
    let ran = false
    const slow = mutex.run(() => tick(30), {
      timeoutMs: 1000,
      onTimeout: () => new Error('timeout'),
    })
    const late = mutex.run(
      async () => {
        ran = true
      },
      { timeoutMs: 5, onTimeout: () => new APIError(503, 'busy') }
    )
    await expect(late).rejects.toMatchObject({ code: 503 })
    await slow
    // The lock is free again for the next caller.
    await mutex.run(async () => {}, {
      timeoutMs: 100,
      onTimeout: () => new Error('timeout'),
    })
    expect(ran).toBe(false)
    expect(mutex.size).toBe(0)
  })

  it('lets go of the lock when a function throws', async () => {
    const mutex = new Mutex()
    const opts = { timeoutMs: 100, onTimeout: () => new Error('timeout') }
    await expect(
      mutex.run(async () => {
        throw new Error('boom')
      }, opts)
    ).rejects.toThrow('boom')
    await expect(mutex.run(async () => 'next', opts)).resolves.toBe('next')
  })
})

describe('commands', () => {
  const t = testDatabase()

  beforeAll(() => {
    t.insert('users', [
      {
        id: 'active',
        username: 'active',
        data: {},
      },
      {
        id: 'gone',
        username: 'gone',
        data: {},
        deactivated_time: Date.now(),
      },
    ])
  })

  it('serializes commands, and runs one called inside another at once', async () => {
    const events: string[] = []
    const inner = command('test.inner', async (name: string) => {
      events.push(`inner ${name}`)
      return name
    })
    const outer = command('test.outer', async (name: string) => {
      events.push(`start ${name}`)
      await tick()
      const result = await inner(name)
      events.push(`end ${name}`)
      return result
    })
    const results = await t.run(() => Promise.all([outer('a'), outer('b')]))
    expect(results).toEqual(['a', 'b'])
    expect(events).toEqual([
      'start a',
      'inner a',
      'end a',
      'start b',
      'inner b',
      'end b',
    ])
  })

  it('starts after-work once the command is done, and only if it succeeded', async () => {
    const events: string[] = []
    const next = command('test.next', async () => {
      events.push('next')
    })
    const work = command('test.work', async (fail: boolean) => {
      afterCommand(async () => {
        events.push('after')
        // A command from after-work queues behind the others.
        await next(undefined)
      })
      events.push('work')
      if (fail) throw new APIError(400, 'refused')
    })
    await t.run(() => work(false))
    await tick()
    expect(events).toEqual(['work', 'after', 'next'])

    events.length = 0
    await expect(t.run(() => work(true))).rejects.toMatchObject({ code: 400 })
    await tick()
    expect(events).toEqual(['work'])
  })

  it('refuses a command for a Deactivated or unknown User', async () => {
    const ping = command('test.ping', async () => 'pong')
    await expect(t.run(() => ping(undefined, { uid: 'active' }))).resolves.toBe(
      'pong'
    )
    await expect(
      t.run(() => ping(undefined, { uid: 'gone' }))
    ).rejects.toMatchObject({ code: 403 })
    await expect(
      t.run(() => ping(undefined, { uid: 'nobody' }))
    ).rejects.toMatchObject({ code: 404 })
  })

  it("makes a command's transactions strict", async () => {
    const write = command('test.strict', async () =>
      getDb().tx(async (tx) => {
        await tx.none(
          `update users set username = 'renamed' where id = 'active'`
        )
        // A read after a staged write: the command must read first.
        await tx.one(`select username from users where id = 'active'`)
      })
    )
    await expect(t.run(() => write(undefined))).rejects.toThrow(
      /Strict transaction/
    )
    expect(t.query(`select username from users where id = 'active'`)).toEqual([
      { username: 'active' },
    ])
  })

  it('returns errors as data from the coordinator', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    command('test.refuse', async () => {
      throw new APIError(409, 'conflict', { why: 'test' })
    })
    command('test.crash', async () => {
      throw new Error('internal detail')
    })
    const runner = createRunner()
    expect(
      await t.run(() =>
        execCommand(runner, { name: 'test.refuse', args: undefined })
      )
    ).toEqual({
      ok: false,
      code: 409,
      message: 'conflict',
      details: { why: 'test' },
    })
    expect(
      await t.run(() =>
        execCommand(runner, { name: 'test.crash', args: undefined })
      )
    ).toEqual({ ok: false, code: 500, message: 'Something went wrong.' })
  })
})
