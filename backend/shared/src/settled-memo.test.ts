import { describe, expect, it } from 'vitest'

import { settledMemo } from './settled-memo'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('settledMemo', () => {
  it('never hands one request another’s pending read', async () => {
    const reads = [deferred<number>(), deferred<number>()]
    let calls = 0
    const memo = settledMemo(60_000, () => reads[calls++].promise)
    const first = memo.get(undefined, 'k')
    const second = memo.get(undefined, 'k')
    expect(calls).toBe(2)
    // The first read never settles (its request was cancelled): the second
    // still gets its own answer.
    reads[1].resolve(2)
    expect(await second).toBe(2)
    void first
  })

  it('reuses a settled value for its time, then reads again', async () => {
    let time = 0
    let calls = 0
    const memo = settledMemo(
      60_000,
      async () => ++calls,
      () => time
    )
    expect(await memo.get(undefined, 'k')).toBe(1)
    time = 59_999
    expect(await memo.get(undefined, 'k')).toBe(1)
    expect(await memo.get(undefined, 'other')).toBe(2)
    expect(await memo.get(undefined, 'other')).toBe(2)
    time = 59_999 + 60_000
    expect(await memo.get(undefined, 'other')).toBe(3)
  })

  it('keeps nothing from a failed read', async () => {
    let calls = 0
    const memo = settledMemo(60_000, async () => {
      if (++calls === 1) throw new Error('D1 is down')
      return calls
    })
    await expect(memo.get(undefined, 'k')).rejects.toThrow('D1 is down')
    expect(await memo.get(undefined, 'k')).toBe(2)
    memo.forget()
    expect(await memo.get(undefined, 'k')).toBe(3)
  })

  it('doesn’t keep a read begun before forget', async () => {
    const reads = [deferred<string>(), deferred<string>()]
    let calls = 0
    const memo = settledMemo(60_000, () => reads[calls++].promise)
    const before = memo.get(undefined, 'k')
    memo.forget()
    reads[0].resolve('old')
    // Its own request still gets it.
    expect(await before).toBe('old')
    const after = memo.get(undefined, 'k')
    expect(calls).toBe(2)
    reads[1].resolve('new')
    expect(await after).toBe('new')
  })

  it('keeps the newer of two reads, whichever lands last', async () => {
    let time = 0
    const reads = [deferred<string>(), deferred<string>(), deferred<string>()]
    let calls = 0
    const memo = settledMemo(
      60_000,
      () => reads[calls++].promise,
      () => time
    )
    // Last week's read, slow; then this week's.
    const older = memo.get(undefined, 'last week')
    const newer = memo.get(undefined, 'this week')
    reads[1].resolve('this week')
    expect(await newer).toBe('this week')
    time = 30_000
    reads[0].resolve('last week')
    expect(await older).toBe('last week')
    // This week's stays, and its time wasn't restarted by the older read.
    expect(await memo.get(undefined, 'this week')).toBe('this week')
    expect(calls).toBe(2)
    time = 60_000
    const again = memo.get(undefined, 'this week')
    expect(calls).toBe(3)
    void again
  })
})
