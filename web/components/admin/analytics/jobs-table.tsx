import clsx from 'clsx'

import type { AnalyticsReport } from 'common/api/admin-types'
import { Table } from 'web/components/widgets/table'
import { formatCount, formatMs } from './format'

type Job = Extract<AnalyticsReport, { available: true }>['jobs'][number]

/**
 * Each scheduled job's attempts in the period, including Workflow retries.
 * Busy firings found the job still running from an earlier one.
 */
export function JobsTable(props: { jobs: Job[] }) {
  const { jobs } = props
  if (!jobs.length)
    return (
      <p className="text-ink-500 text-sm">No scheduled job activity recorded in this period yet.</p>
    )
  return (
    <div className="overflow-x-auto">
      <Table>
        <thead>
          <tr>
            <th>Job</th>
            <th className="text-right">Attempts</th>
            <th className="text-right">Failed</th>
            <th className="text-right">Deferred</th>
            <th className="text-right">Busy</th>
            <th className="text-right">95th %</th>
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr key={job.name}>
              <td className="font-mono text-xs">{job.name}</td>
              <td className="text-right">{formatCount(job.runs)}</td>
              <td
                className={clsx('text-right', job.failed > 0 && 'text-scarlet-600 font-semibold')}
              >
                {formatCount(job.failed)}
              </td>
              <td className="text-right">{formatCount(job.deferred)}</td>
              <td className="text-right">{formatCount(job.busy)}</td>
              <td className="text-right">{job.p95Ms == null ? '–' : formatMs(job.p95Ms)}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  )
}
