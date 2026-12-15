import { describe, it, expect, beforeEach, vi } from 'vitest'

import { MINUTE_MS } from 'common/util/time'
import { sqliteAvailable, testDatabase, type TestDatabase } from 'shared/test/d1'
import { JobDeferredError } from './budget'
import {
  claimSlot,
  releaseJobLease,
  runJob,
  startJobWorkflow,
  startManualJobWorkflow,
  type JobContext,
} from './run-job'

// A job's firings and runs, recorded in scheduler_info: each firing is
// claimed once, runs never overlap, and failures are kept for the Jobs page.

const describeSqlite = sqliteAvailable ? describe : describe.skip

describeSqlite('scheduled job runs', () => {
  let t: TestDatabase
  const row = () =>
    t.query<{
      last_slot: number | null
      lease_until: number | null
      lease_owner: string | null
      last_start_time: number | null
      last_end_time: number | null
      last_error: string | null
      last_error_time: number | null
    }>(`select * from scheduler_info where job_name = 'unban-users'`)[0]

  beforeEach(() => {
    t = testDatabase()
  })

  it('claims each firing once, and only in order', async () => {
    await t.run(async () => {
      expect(await claimSlot('unban-users', 2000)).toBe(true)
      expect(await claimSlot('unban-users', 2000)).toBe(false)
      expect(await claimSlot('unban-users', 1000)).toBe(false)
      expect(await claimSlot('unban-users', 3000)).toBe(true)
    })
    expect(row().last_slot).toBe(3000)
  })

  it('records a run, and tells the next one when the last ran', async () => {
    const contexts: JobContext[] = []
    const job = async (ctx: JobContext) => {
      contexts.push(ctx)
    }
    await t.run(async () => {
      expect(await runJob('unban-users', job)).toBe('done')
      expect(await runJob('unban-users', job)).toBe('done')
    })
    expect(contexts[0]).toEqual({
      runId: expect.any(String),
      startedAt: expect.any(Number),
      lastStartTime: undefined,
      lastEndTime: undefined,
    })
    expect(contexts[1].lastStartTime).toEqual(expect.any(Number))
    expect(contexts[1].lastEndTime).toEqual(expect.any(Number))
    expect(row()).toMatchObject({ lease_until: null, last_error: null })
  })

  it("doesn't start a run while another holds the job", async () => {
    let finish = () => {}
    const slow = () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
    await t.run(async () => {
      const first = runJob('unban-users', slow)
      // Let the first run take its lease.
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(row().lease_until).toBeGreaterThan(Date.now())
      expect(await runJob('unban-users', async () => {})).toBe('busy')
      finish()
      expect(await first).toBe('done')
      expect(await runJob('unban-users', async () => {})).toBe('done')
    })
  })

  it('reserves a manual run before calling the Workflow binding', async () => {
    let release = () => {}
    const create = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    const workflow = { create } as unknown as Parameters<typeof startManualJobWorkflow>[0]
    await t.run(async () => {
      const first = startManualJobWorkflow(workflow, 'unban-users')
      await new Promise((resolve) => setTimeout(resolve, 0))
      await expect(startManualJobWorkflow(workflow, 'unban-users')).rejects.toMatchObject({
        code: 409,
      })
      expect(create).toHaveBeenCalledTimes(1)
      release()
      const owner = await first
      expect(await runJob('unban-users', async () => {}, { owner, reserved: true })).toBe('done')
      expect(await runJob('unban-users', async () => {}, { owner, reserved: true })).toBe('busy')
    })
  })

  it('takes over a lease that has run out', async () => {
    t.insert('scheduler_info', {
      job_name: 'unban-users',
      lease_until: Date.now() - MINUTE_MS,
    })
    await t.run(async () => {
      expect(await runJob('unban-users', async () => {})).toBe('done')
    })
  })

  it("gives a Workflow instance's retry the lease it still holds", async () => {
    // The instance's first attempt took the lease and was cut off (a step
    // timeout, an evicted Worker) before letting go of it.
    t.insert('scheduler_info', {
      job_name: 'unban-users',
      lease_until: Date.now() + MINUTE_MS,
      lease_owner: 'unban-users-1000',
    })
    await t.run(async () => {
      // Another run is still kept out.
      expect(await runJob('unban-users', async () => {})).toBe('busy')
      expect(await runJob('unban-users', async () => {}, { owner: 'other' })).toBe('busy')
      // The retry runs it.
      expect(
        await runJob('unban-users', async () => {}, {
          owner: 'unban-users-1000',
        })
      ).toBe('done')
    })
    expect(row()).toMatchObject({ lease_until: null, lease_owner: null })
  })

  it("keeps a Workflow run's lease through a failed attempt, until the instance lets go", async () => {
    await t.run(async () => {
      await expect(
        runJob(
          'unban-users',
          async () => {
            throw new Error('D1 was unhappy')
          },
          { owner: 'unban-users-1000' }
        )
      ).rejects.toThrow('D1 was unhappy')
    })
    expect(row()).toMatchObject({
      lease_owner: 'unban-users-1000',
      last_error: 'D1 was unhappy',
    })
    expect(row().lease_until).toBeGreaterThan(Date.now())

    // Another instance's release leaves it alone; its own lets go.
    await t.run(() => releaseJobLease('unban-users', 'unban-users-2000'))
    expect(row().lease_owner).toBe('unban-users-1000')
    await t.run(() => releaseJobLease('unban-users', 'unban-users-1000'))
    expect(row()).toMatchObject({ lease_until: null, lease_owner: null })
    await t.run(async () => {
      expect(await runJob('unban-users', async () => {})).toBe('done')
    })
  })

  it('records a failure and lets go of the job', async () => {
    await t.run(async () => {
      await expect(
        runJob('unban-users', async () => {
          throw new Error('D1 was unhappy')
        })
      ).rejects.toThrow('D1 was unhappy')
    })
    expect(row()).toMatchObject({
      lease_until: null,
      last_end_time: null,
      last_error: 'D1 was unhappy',
    })
    expect(row().last_error_time).toEqual(expect.any(Number))

    await t.run(async () => {
      expect(await runJob('unban-users', async () => {})).toBe('done')
    })
    expect(row().last_error).toBeNull()
  })

  it('records a deferral like a failure, but warns instead of erroring', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await t.run(async () => {
        await expect(
          runJob('unban-users', async () => {
            throw new JobDeferredError('3 left for the next run')
          })
        ).rejects.toBeInstanceOf(JobDeferredError)
      })
      expect(row()).toMatchObject({
        lease_until: null,
        last_end_time: null,
        last_error: '3 left for the next run',
      })
      expect(error).not.toHaveBeenCalled()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('[unban-users] Deferred.'))
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
  })

  it.each([
    { stage: 'acquiring the lease', event: 'insert', jobStarts: false },
    { stage: 'recording completion', event: 'update of last_end_time', jobStarts: true },
    {
      stage: 'recording a deferral',
      event: 'update of last_error_time',
      jobStarts: true,
      failure: new JobDeferredError('later'),
    },
  ])('records one failed attempt when $stage fails', async ({ event, jobStarts, failure }) => {
    const writeDataPoint = vi.fn()
    Object.assign(t.env, { METRICS: { writeDataPoint } })
    t.sqlite.exec(`
      create trigger reject_scheduler_write before ${event} on scheduler_info
      begin
        select raise(abort, 'scheduler write failed');
      end;
    `)
    const job = vi.fn(async () => {
      if (failure) throw failure
    })

    await expect(t.run(() => runJob('unban-users', job))).rejects.toThrow('scheduler write failed')
    expect(job).toHaveBeenCalledTimes(jobStarts ? 1 : 0)
    expect(writeDataPoint).toHaveBeenCalledTimes(1)
    expect(writeDataPoint.mock.calls[0][0].blobs.slice(0, 3)).toEqual([
      'job',
      'unban-users',
      'failed',
    ])
  })

  it('records a metric for each outcome of a run', async () => {
    const writeDataPoint = vi.fn()
    Object.assign(t.env, { METRICS: { writeDataPoint } })
    const outcomes = () => writeDataPoint.mock.calls.map(([point]) => point.blobs.slice(0, 3))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await t.run(async () => {
        await runJob('unban-users', async () => {})
        await expect(
          runJob('unban-users', async () => {
            throw new JobDeferredError('later')
          })
        ).rejects.toBeInstanceOf(JobDeferredError)
        await expect(
          runJob('unban-users', async () => {
            throw new Error('broken')
          })
        ).rejects.toThrow('broken')
        await t.db.none('update scheduler_info set lease_until = $1 where job_name = $2', [
          Date.now() + MINUTE_MS,
          'unban-users',
        ])
        expect(await runJob('unban-users', async () => {})).toBe('busy')
      })
    } finally {
      warn.mockRestore()
      error.mockRestore()
    }
    expect(outcomes()).toEqual([
      ['job', 'unban-users', 'done'],
      ['job', 'unban-users', 'deferred'],
      ['job', 'unban-users', 'failed'],
      ['job', 'unban-users', 'busy'],
    ])
    expect(writeDataPoint.mock.calls[0][0].blobs[4]).toBe('inline')
    expect(writeDataPoint.mock.calls[3][0].doubles[0]).toBe(0)
  })

  it('starts one Workflow instance per firing', async () => {
    const created: string[] = []
    const workflow = {
      create: async ({ id }: { id: string }) => {
        if (created.includes(id))
          throw new Error('instance.already_exists: (instance.already_exists)')
        created.push(id)
      },
    }
    const jobs = workflow as unknown as Parameters<typeof startJobWorkflow>[0]
    expect(await startJobWorkflow(jobs, 'refresh-achievements', 1000)).toBe(
      'refresh-achievements-1000'
    )
    expect(await startJobWorkflow(jobs, 'refresh-achievements', 1000)).toBe(
      'refresh-achievements-1000'
    )
    expect(created).toEqual(['refresh-achievements-1000'])
    await expect(
      startJobWorkflow(
        { create: async () => Promise.reject(new Error('(body)')) } as never,
        'refresh-achievements',
        2000
      )
    ).rejects.toThrow('(body)')
  })
})
