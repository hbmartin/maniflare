import type { InstanceStats, PeriodCounts } from 'common/api/admin-types'
import { APIError } from 'common/api/utils'
import { DAY_MS, MONTH_MS, WEEK_MS } from 'common/util/time'
import { throwErrorIfNotAdmin } from 'shared/helpers/auth'
import { isJobName, JOB_NAMES, JOBS } from 'shared/jobs/catalog'
import { startJobWorkflow } from 'shared/jobs/run-job'
import { getContext } from 'shared/runtime/context'
import { createSupabaseDirectClient } from 'shared/supabase/init'
import type { APIHandler } from './helpers/endpoint'

type SchedulerRow = {
  job_name: string
  last_start_time: number | null
  last_end_time: number | null
  lease_until: number | null
  last_error: string | null
  last_error_time: number | null
}

export const adminJobs: APIHandler<'admin-jobs'> = async (_, auth) => {
  throwErrorIfNotAdmin(auth)
  const rows = await createSupabaseDirectClient().manyOrNone<SchedulerRow>(
    `select job_name, last_start_time, last_end_time, lease_until,
       last_error, last_error_time
     from scheduler_info`
  )
  const byName = Object.fromEntries(rows.map((r) => [r.job_name, r]))
  const now = Date.now()
  return {
    jobs: JOB_NAMES.map((name) => {
      const row = byName[name] as SchedulerRow | undefined
      return {
        name,
        ...JOBS[name],
        lastStartTime: row?.last_start_time ?? null,
        lastEndTime: row?.last_end_time ?? null,
        lastError: row?.last_error ?? null,
        lastErrorTime: row?.last_error_time ?? null,
        running: !!row?.lease_until && row.lease_until > now,
      }
    }),
  }
}

// A run started here is a Workflow instance whatever the job's mode, so it
// gets the Workflow's retries and shows in the dashboard. A job already
// running is refused: the run would find it busy and end without running.
export const adminRunJob: APIHandler<'admin-run-job'> = async (
  { name },
  auth
) => {
  throwErrorIfNotAdmin(auth)
  if (!isJobName(name)) throw new APIError(404, `No job named ${name}`)
  const { JOBS: workflow } = getContext().env
  if (!workflow) throw new APIError(503, 'The jobs Workflow is not bound')
  const running = await createSupabaseDirectClient().oneOrNone(
    `select 1 from scheduler_info where job_name = $1 and lease_until > $2`,
    [name, Date.now()]
  )
  if (running) throw new APIError(409, `${name} is already running`)
  return { instanceId: await startJobWorkflow(workflow, name, 'manual') }
}

// The aggregate over the last day, week and month, as columns day, week
// and month.
const periods = (column: string, aggregate = 'count(*)') =>
  ['day', 'week', 'month']
    .map(
      (p) =>
        `coalesce(${aggregate} filter (where ${column} > $(${p})), 0) as ${p}`
    )
    .join(', ')

export const adminStats: APIHandler<'admin-stats'> = async (_, auth) => {
  throwErrorIfNotAdmin(auth)
  const now = Date.now()
  const since = {
    day: now - DAY_MS,
    week: now - WEEK_MS,
    month: now - MONTH_MS,
  }
  const [
    [users],
    [activeUsers],
    [newUsers],
    [marketsCreated],
    [bets],
    [comments],
    [volume],
    [invitations],
  ] = await createSupabaseDirectClient().multi(
    `select count(*) as n, coalesce(sum(balance), 0) as balance from users;
     select ${periods('created_time', 'count(distinct user_id)')}
       from (select user_id, created_time from contract_bets
             where created_time > $(month)
             union all
             select user_id, created_time from contract_comments
             where created_time > $(month));
     select ${periods('created_time')} from users
       where created_time > $(month);
     select ${periods('created_time')} from contracts
       where created_time > $(month);
     select ${periods('created_time')} from contract_bets
       where created_time > $(month) and coalesce(is_redemption, 0) = 0;
     select ${periods('created_time')} from contract_comments
       where created_time > $(month);
     select ${periods('created_time', 'sum(abs(amount))')} from contract_bets
       where created_time > $(month) and coalesce(is_redemption, 0) = 0;
     select count(*) as n from invitations
       where accepted_time is null and revoked_time is null`,
    since
  )
  const counts = (row: PeriodCounts): PeriodCounts => ({
    day: Number(row.day),
    week: Number(row.week),
    month: Number(row.month),
  })
  const stats: InstanceStats = {
    users: users.n,
    activeUsers: counts(activeUsers),
    newUsers: counts(newUsers),
    marketsCreated: counts(marketsCreated),
    bets: counts(bets),
    comments: counts(comments),
    volume: counts(volume),
    pendingInvitations: invitations.n,
    totalBalance: users.balance,
  }
  return stats
}
