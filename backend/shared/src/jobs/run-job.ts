import type { Workflow } from '@cloudflare/workers-types'

import { MINUTE_MS } from 'common/util/time'
import { withMonitoringContext } from 'shared/monitoring/context'
import { log } from 'shared/monitoring/log'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import { JOBS, jobInstanceId, type JobMode, type JobName } from './catalog'

export type JobContext = { lastStartTime?: number; lastEndTime?: number }
export type JobFn = (ctx: JobContext) => Promise<unknown>
export type JobParams = { job: JobName }

// How long a run holds its job, so the next firing doesn't start it again
// while it runs. An inline run lives at most as long as the cron invocation
// (15 minutes); a Workflow step times out at 30.
export const LEASE_MS: Record<JobMode, number> = {
  inline: 15 * MINUTE_MS,
  workflow: 35 * MINUTE_MS,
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
 */
export async function runJob(
  job: JobName,
  fn: JobFn,
  opts: { owner?: string } = {}
): Promise<'done' | 'busy'> {
  const db = createSupabaseDirectClient()
  const startTime = Date.now()
  const leaseUntil = startTime + LEASE_MS[JOBS[job].mode]
  const owner = opts.owner ?? null
  const [, priorRows, acquired] = await db.multi<{
    last_start_time: number | null
    last_end_time: number | null
  }>(
    `${ENSURE_ROW};
     select last_start_time, last_end_time from scheduler_info
     where job_name = $1;
     update scheduler_info
     set lease_until = $2, lease_owner = $4, last_start_time = $3
     where job_name = $1
       and (coalesce(lease_until, 0) < $3 or lease_owner = $4)
     returning job_name`,
    [job, leaseUntil, startTime, owner]
  )
  if (!acquired.length) {
    log(`[${job}] Still running from an earlier firing; skipped.`)
    return 'busy'
  }
  const prior = priorRows[0]

  // Lets go of the lease only if it's still this run's.
  const release = `lease_owner = case when lease_until = $2 then null
      else lease_owner end,
    lease_until = case when lease_until = $2 then null else lease_until end`

  return await withMonitoringContext(
    { job, traceId: crypto.randomUUID() },
    async () => {
      log(`[${job}] Starting.`)
      try {
        await fn({
          lastStartTime: prior?.last_start_time ?? undefined,
          lastEndTime: prior?.last_end_time ?? undefined,
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        log.error(`[${job}] Failed.`, { err })
        await db.none(
          `update scheduler_info set ${release}, last_error = $3,
             last_error_time = $4
           where job_name = $1`,
          [job, leaseUntil, message.slice(0, 2000), Date.now()]
        )
        throw err
      }
      await db.none(
        `update scheduler_info set ${release}, last_end_time = $3,
           last_error = null
         where job_name = $1`,
        [job, leaseUntil, Date.now()]
      )
      log(`[${job}] Done in ${Date.now() - startTime} ms.`)
      return 'done' as const
    }
  )
}

/**
 * Starts a job's Workflow instance. One instance per job and firing: one
 * already started for that firing counts as started.
 */
export async function startJobWorkflow(
  jobs: Workflow<JobParams>,
  job: JobName,
  slot: number | 'manual'
) {
  const id = jobInstanceId(job, slot)
  try {
    await jobs.create({ id, params: { job } })
  } catch (err) {
    if (!(err instanceof Error && err.message.includes('already_exists')))
      throw err
  }
  return id
}
