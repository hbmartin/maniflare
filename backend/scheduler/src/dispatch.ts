import { instanceTimezone } from 'common/instance-timezone'
import { JOBS, type JobName } from 'shared/jobs/catalog'
import { dueJobs } from 'shared/jobs/due'
import {
  claimSlot,
  runJob,
  startJobWorkflow,
  type JobParams,
} from 'shared/jobs/run-job'
import { log } from 'shared/monitoring/log'
import { getContext } from 'shared/runtime/context'
import { JOB_FUNCTIONS } from './registry'

/**
 * The cron trigger's minute: starts every job due at `scheduledTime`. Inline
 * jobs run here, side by side; Workflow jobs are handed to their Workflow.
 */
export async function dispatchScheduled(scheduledTime: number) {
  const { env } = getContext()
  const due = dueJobs(scheduledTime, instanceTimezone())
  await Promise.all(
    due.map(async (job) => {
      try {
        if (!(await claimSlot(job, scheduledTime))) return
        if (JOBS[job].mode === 'workflow' && env.JOBS) {
          await startJobWorkflow(env.JOBS, job, scheduledTime)
        } else {
          await runScheduledJob(job, undefined, scheduledTime)
        }
      } catch (err) {
        // runJob has recorded and logged a failed run.
        log.error(`[${job}] Couldn't be run or started.`, { err })
      }
    })
  )
}

/**
 * Runs a job now, here: the cron minute's inline jobs, and Workflow steps,
 * which pass their instance's id as `owner`.
 */
export const runScheduledJob = (
  job: JobName,
  owner?: string,
  startedAt?: number,
  reserved?: boolean
) => runJob(job, JOB_FUNCTIONS[job], { owner, startedAt, reserved })

export type { JobParams }
