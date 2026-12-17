import { useState } from 'react'
import { orderBy } from 'lodash'

import type { JobStatus } from 'common/api/admin-types'
import { useEvent } from 'client-common/hooks/use-event'
import { adminOnly } from 'web/components/admin/admin-only'
import { AdminPage } from 'web/components/admin/admin-page'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { RelativeTimestamp } from 'web/components/relative-timestamp'
import { useInstance } from 'web/lib/instance'
import { api } from 'web/lib/api/api'

// The scheduled jobs: when each runs, how its last run went, and a button
// to run one now.

export const getServerSideProps = adminOnly<{ jobs: JobStatus[] }>(async (_ctx, api) => ({
  props: { jobs: (await api('admin-jobs', {})).jobs },
}))

export default function JobsPage(props: { jobs: JobStatus[] }) {
  const { timezone } = useInstance()
  const [data, setData] = useState(props.jobs)
  const refresh = useEvent(async () => setData((await api('admin-jobs', {})).jobs))
  // Failing jobs first, then the ones that ran longest ago.
  const jobs = orderBy(data, [(j) => !!j.lastError, (j) => j.lastStartTime ?? 0], ['desc', 'asc'])

  return (
    <AdminPage
      title="Scheduled jobs"
      description="Last runs, failures and manual runs."
      url="/admin/jobs"
      trackPageView="admin jobs page"
    >
      <p className="text-ink-600 text-sm">
        Schedules are croner patterns, seconds first. Those that name an hour or a day keep{' '}
        {timezone} time; the others run on a fixed interval.
      </p>
      <Col className="divide-ink-200 divide-y">
        {jobs.map((job) => (
          <JobRow key={job.name} job={job} onRun={refresh} />
        ))}
      </Col>
    </AdminPage>
  )
}

function JobRow(props: { job: JobStatus; onRun: () => void }) {
  const { job, onRun } = props
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()

  const run = async () => {
    setBusy(true)
    setMessage(undefined)
    try {
      const { instanceId } = await api('admin-run-job', { name: job.name })
      setMessage(`Started ${instanceId}.`)
      onRun()
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not start the job.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Col className="gap-1 py-3">
      <Row className="items-center justify-between gap-2">
        <Col>
          <span className="font-semibold">{job.name}</span>
          <span className="text-ink-600 text-sm">{job.description}</span>
        </Col>
        <Button size="xs" color="gray-outline" loading={busy} onClick={run}>
          Run now
        </Button>
      </Row>
      <Row className="text-ink-600 flex-wrap gap-x-4 text-xs">
        <span>
          <code>{job.schedule}</code> · {job.mode}
        </span>
        {job.running && <span className="text-primary-700">Running</span>}
        <span>
          Last started{' '}
          {job.lastStartTime ? <RelativeTimestamp time={job.lastStartTime} /> : 'never'}
        </span>
        <span>
          Last succeeded {job.lastEndTime ? <RelativeTimestamp time={job.lastEndTime} /> : 'never'}
        </span>
      </Row>
      {job.lastError && (
        <p className="text-error wrap-break-word text-sm">
          Failed {job.lastErrorTime && <RelativeTimestamp time={job.lastErrorTime} />}:{' '}
          {job.lastError}
        </p>
      )}
      {message && <p className="text-ink-600 text-sm">{message}</p>}
    </Col>
  )
}
