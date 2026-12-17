import { useState } from 'react'
import { orderBy } from 'lodash'

import type { JobStatus } from 'common/api/admin-types'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { Row } from 'web/components/layout/row'
import { RelativeTimestamp } from 'web/components/relative-timestamp'
import { SEO } from 'web/components/SEO'
import { useAdmin } from 'web/hooks/use-admin'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useInstance } from 'web/lib/instance'
import { api } from 'web/lib/api/api'

// The scheduled jobs: when each runs, how its last run went, and a button
// to run one now.

export default function JobsPage() {
  const isAdmin = useAdmin()
  const { timezone } = useInstance()
  const { data, refresh } = useAPIGetter('admin-jobs', isAdmin ? {} : undefined)
  if (!isAdmin) return <></>
  // Failing jobs first, then the ones that ran longest ago.
  const jobs = orderBy(
    data?.jobs ?? [],
    [(j) => !!j.lastError, (j) => j.lastStartTime ?? 0],
    ['desc', 'asc']
  )

  return (
    <Page trackPageView={'admin jobs page'}>
      <SEO
        title="Scheduled jobs"
        description="Last runs, failures and manual runs."
        url="/admin/jobs"
      />
      <Col className="w-full gap-4 px-4 pb-10 lg:px-8">
        <PageHeader title="Scheduled jobs" className="pb-0" />
        <p className="text-ink-600 text-sm">
          Schedules are croner patterns, seconds first. Those that name an hour or a day keep{' '}
          {timezone} time; the others run on a fixed interval.
        </p>
        <Col className="divide-ink-200 divide-y">
          {jobs.map((job) => (
            <JobRow key={job.name} job={job} onRun={refresh} />
          ))}
        </Col>
      </Col>
    </Page>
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
