import type { Workflow } from '@cloudflare/workers-types'

import { APIError } from 'common/api/utils'
import type { DigestRefusalRepair } from 'shared/email/movement-digests'
import { MINUTE_MS } from 'common/util/time'
import { recordMetric } from 'shared/metrics'
import { withMonitoringContext } from 'shared/monitoring/context'
import { log } from 'shared/monitoring/log'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { CRON_WALL_TIME_MS, JobDeferredError, WORKFLOW_STEP_TIMEOUT_MS } from './budget'
import { JOBS, jobInstanceId, type JobMode, type JobName } from './catalog'

export type JobContext = {
  runId: string
  startedAt: number
  /** Wall-time limit of the current invocation, in epoch milliseconds. */
  invocationDeadlineAt?: number
  lastStartTime?: number
  lastEndTime?: number
}
export type JobFn = (ctx: JobContext) => Promise<unknown>
export type JobParams = { job: JobName; startedAt?: number; reserved?: boolean }
export type JobWorkflowParams = JobParams | DigestRefusalRepair
export type RunJobOptions = Pick<JobContext, 'invocationDeadlineAt'> & {
  owner?: string
  startedAt?: number
  reserved?: boolean
}

// How long a run holds its job, so the next firing doesn't start it again
// while it runs. An inline run lives at most as long as the cron invocation;
// a Workflow step is held a little past its timeout.
const LEASE_MS: Record<JobMode, number> = {
  inline: CRON_WALL_TIME_MS,
  workflow: WORKFLOW_STEP_TIMEOUT_MS + 5 * MINUTE_MS,
}

const ENSURE_ROW = `insert into scheduler_info (job_name) values ($1)
  on conflict (job_name) do nothing`

/**
 * Claims a firing of a job, so a firing delivered twice dispatches it once.
 * Firings are claimed in order: an earlier one than the last claimed is
 * refused too.
 */
export async function claimSlot(job: JobName, slot: number) {
  const db = createSupabaseDirectClient()
  const [, claimed] = await db.multi(
    `${ENSURE_ROW};
     update scheduler_info set last_slot = $2
     where job_name = $1 and coalesce(last_slot, 0) < $2
     returning job_name`,
    [job, slot]
  )
  return claimed.length > 0
}

/**
 * Runs a job unless a run of it already holds its lease, and records how the
 * run went in scheduler_info. A failure is recorded and thrown.
 *
 * `owner` names the run: a Workflow instance's id. A lease held under the
 * same owner is taken back, so the retry of a step that timed out or whose
 * Worker was evicted runs the job, instead of finding its own lease and
 * returning 'busy', which would end the instance as if the job had run.
 * A failed attempt of an owned run keeps the lease for the instance's next
 * retry; the instance lets go of it with releaseJobLease once it gives up.
 */
export async function runJob(
  job: JobName,
  fn: JobFn,
  opts: RunJobOptions = {}
): Promise<'done' | 'busy'> {
  const startTime = Date.now()
  let outcome: 'done' | 'busy' | 'deferred' | 'failed' = 'failed'
  try {
    outcome = await runJobAttempt(job, fn, opts, startTime)
    return outcome
  } catch (err) {
    if (err instanceof JobDeferredError) outcome = 'deferred'
    throw err
  } finally {
    recordMetric({
      kind: 'job',
      name: job,
      outcome,
      source: opts.owner ? 'workflow' : 'inline',
      durationMs: outcome === 'busy' ? 0 : Date.now() - startTime,
    })
  }
}

async function runJobAttempt(job: JobName, fn: JobFn, opts: RunJobOptions, startTime: number) {
  const db = createSupabaseDirectClient()
  const leaseUntil = startTime + LEASE_MS[opts.owner ? 'workflow' : JOBS[job].mode]
  const attempt = crypto.randomUUID()
  const owner = opts.owner ?? null
  const [, priorRows, acquired] = await db.multi<{
    last_start_time: number | null
    last_end_time: number | null
  }>(
    `${ENSURE_ROW};
     select last_start_time, last_end_time from scheduler_info
     where job_name = $1;
     update scheduler_info
     set lease_until = $2, lease_owner = $4, last_start_time = $3, lease_attempt = $5
     where job_name = $1
       and (lease_owner = $4 or (not $6 and coalesce(lease_until, 0) <= $3))
     returning job_name`,
    [job, leaseUntil, startTime, owner, attempt, !!opts.reserved]
  )
  if (!acquired.length) {
    log(`[${job}] Still running from an earlier firing; skipped.`)
    return 'busy'
  }
  const prior = priorRows[0]

  const release = 'lease_owner = null, lease_until = null, lease_attempt = null'
  return await withMonitoringContext({ job, traceId: crypto.randomUUID() }, async () => {
    log(`[${job}] Starting.`)
    try {
      await fn({
        runId: owner ?? jobInstanceId(job, opts.startedAt ?? startTime),
        startedAt: opts.startedAt ?? startTime,
        invocationDeadlineAt: opts.invocationDeadlineAt,
        lastStartTime: prior?.last_start_time ?? undefined,
        lastEndTime: prior?.last_end_time ?? undefined,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (err instanceof JobDeferredError) {
        log.warn(`[${job}] Deferred.`, { reason: message })
      } else {
        log.error(`[${job}] Failed.`, { err })
      }
      await db.none(
        `update scheduler_info set ${owner ? 'lease_attempt = null' : release}, last_error = $3,
             last_error_time = $4
           where job_name = $1 and lease_attempt = $2`,
        [job, attempt, message.slice(0, 2000), Date.now()]
      )
      throw err
    }
    await db.none(
      `update scheduler_info set ${release}, last_end_time = $3,
           last_error = null
         where job_name = $1 and lease_attempt = $2`,
      [job, attempt, Date.now()]
    )
    log(`[${job}] Done in ${Date.now() - startTime} ms.`)
    return 'done' as const
  })
}

/**
 * Lets go of the lease a Workflow instance holds on its job, once it has no
 * retry left. A lease another run has taken since is left alone.
 */
export async function releaseJobLease(job: JobName, owner: string) {
  await createSupabaseDirectClient().none(
    `update scheduler_info
     set lease_owner = null, lease_until = null, lease_attempt = null
     where job_name = $1 and lease_owner = $2`,
    [job, owner]
  )
}

/**
 * Starts a job's Workflow instance. One instance per job and firing: one
 * already started for that firing counts as started.
 */
export async function startJobWorkflow(
  jobs: Workflow<JobWorkflowParams>,
  job: JobName,
  slot: number
) {
  const id = jobInstanceId(job, slot)
  try {
    await jobs.create({ id, params: { job, startedAt: slot } })
  } catch (err) {
    if (!(err instanceof Error && err.message.includes('already_exists'))) throw err
  }
  return id
}

export async function startManualJobWorkflow(jobs: Workflow<JobWorkflowParams>, job: JobName) {
  const startedAt = Date.now()
  const id = `${job}-manual-${crypto.randomUUID()}`
  const db = createSupabaseDirectClient()
  const [, reserved] = await db.multi(
    `${ENSURE_ROW};
     update scheduler_info set lease_owner = $3, lease_until = $4, lease_attempt = null
     where job_name = $1 and coalesce(lease_until, 0) <= $2
     returning job_name`,
    [job, startedAt, id, startedAt + LEASE_MS.workflow]
  )
  if (!reserved.length) throw new APIError(409, `${job} is already running`)

  try {
    await jobs.create({ id, params: { job, startedAt, reserved: true } })
  } catch (err) {
    // A lost response can follow a successful create. Check the same instance.
    try {
      const instance = await jobs.get(id)
      await instance.status()
      return id
    } catch (statusError) {
      if (
        statusError instanceof Error &&
        /not[_ ]found|does not exist/i.test(statusError.message)
      ) {
        await db.none(
          `update scheduler_info set lease_owner = null, lease_until = null
           where job_name = $1 and lease_owner = $2 and lease_attempt is null`,
          [job, id]
        )
      }
      log.error('Could not confirm manual Workflow launch', {
        job,
        id,
        err,
        statusError,
      })
      throw new APIError(503, `Could not confirm that ${job} started`)
    }
  }
  return id
}
