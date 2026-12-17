import Link from 'next/link'
import { useRouter } from 'next/router'
import type { ReactNode } from 'react'

import {
  ANALYTICS_PERIODS,
  type AnalyticsPeriod,
  type AnalyticsReport,
} from 'common/api/admin-types'
import { ActivityChart } from 'web/components/admin/analytics/activity-chart'
import { useAnalyticsReport } from 'web/components/admin/analytics/use-analytics-report'
import { EmailsTable } from 'web/components/admin/analytics/emails-table'
import { EventsTable } from 'web/components/admin/analytics/events-table'
import { JobsTable } from 'web/components/admin/analytics/jobs-table'
import { RealtimeFigures } from 'web/components/admin/analytics/realtime-figures'
import { RouteHealthTable } from 'web/components/admin/analytics/route-health-table'
import { WebAnalyticsCard } from 'web/components/admin/analytics/web-analytics-card'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SectionHeading } from 'web/components/layout/section-heading'
import { Row } from 'web/components/layout/row'
import { SEO } from 'web/components/SEO'
import { ChoicesToggleGroup } from 'web/components/widgets/choices-toggle-group'
import { LoadingIndicator } from 'web/components/widgets/loading-indicator'
import { Button } from 'web/components/buttons/button'
import { useAdmin } from 'web/hooks/use-admin'
import { usePersistentInMemoryState } from 'client-common/hooks/use-persistent-in-memory-state'
import { useDisplayUserById } from 'web/hooks/use-users'
import { withServerApi } from 'web/lib/api/server-api'

// What Workers Analytics Engine recorded (ADR 0007): members' activity and
// events, how the API, pages, scheduled jobs, emails and live updates ran.
// `?user=<id>` narrows it to one User.

export const getServerSideProps = withServerApi(async (_ctx, api) => {
  const user = await api('me', {})
  if (user.role !== 'admin') return { redirect: { destination: '/', permanent: false } }
  return { props: { auth: user } }
})

const PERIOD_LABELS: Record<AnalyticsPeriod, string> = {
  day: 'Last day',
  week: 'Last week',
  month: 'Last month',
}
const PERIOD_CHOICES = Object.fromEntries(ANALYTICS_PERIODS.map((p) => [PERIOD_LABELS[p], p]))

export default function AnalyticsPage() {
  const isAdmin = useAdmin()
  const router = useRouter()
  const userId = typeof router.query.user === 'string' ? router.query.user : undefined
  const [period, setPeriod] = usePersistentInMemoryState<AnalyticsPeriod>(
    'day',
    'admin-analytics-period'
  )
  if (!isAdmin) return null

  return (
    <Page trackPageView="admin analytics page" width="wide">
      <SEO
        title="Analytics"
        description="Events, API and page health, jobs, emails and live updates."
        url="/admin/analytics"
      />
      <Col className="w-full gap-8 px-4 pb-8 lg:px-8">
        <PageHeader title="Analytics" className="pb-0">
          <ChoicesToggleGroup
            currentChoice={period}
            choicesMap={PERIOD_CHOICES}
            setChoice={(choice) => setPeriod(choice as AnalyticsPeriod)}
            ariaLabel="Period"
          />
        </PageHeader>
        {userId && <MemberFilter userId={userId} />}
        <ReportPanel
          key={JSON.stringify([period, userId ?? null])}
          period={period}
          userId={userId}
        />
        <WebAnalyticsCard />
      </Col>
    </Page>
  )
}

function ReportPanel({ period, userId }: { period: AnalyticsPeriod; userId?: string }) {
  const { report, error, retry } = useAnalyticsReport(period, userId)
  if (error !== undefined) return <Failed message={error} retry={retry} />
  if (!report) return <LoadingIndicator />
  if (!report.available) return <Unavailable report={report} retry={retry} />
  return <Report report={report} member={!!userId} />
}

function Report(props: { report: Extract<AnalyticsReport, { available: true }>; member: boolean }) {
  const { report, member } = props
  return (
    <>
      {report.sampled && (
        <p className="text-ink-600 text-sm" role="note">
          Analytics Engine kept a sample of this period's data, so these counts are estimates.{' '}
          {member
            ? "Some of this member's activity may be missing."
            : 'Members with little activity may be missing from member counts.'}
        </p>
      )}
      <Section title="Activity">
        <ActivityChart activity={report.activity} hourly={report.period === 'day'} />
      </Section>
      <Section title="Events">
        <EventsTable events={report.events} />
      </Section>
      <Section title="API" note="Time waiting on D1, KV and other services, not CPU time.">
        <RouteHealthTable routes={report.api} noun="API requests" />
      </Section>
      {!member && (
        <>
          <Section title="Pages" note="How long the Worker waited for each page to start.">
            <RouteHealthTable routes={report.pages} noun="page renders" />
          </Section>
          <Section title="Scheduled jobs">
            <JobsTable jobs={report.jobs} />
          </Section>
          <Section title="Emails">
            <EmailsTable emails={report.emails} />
          </Section>
        </>
      )}
      <Section title="Live updates">
        <RealtimeFigures realtime={report.realtime} member={member} />
      </Section>
    </>
  )
}

function Section(props: { title: string; note?: string; children: ReactNode }) {
  const { title, note, children } = props
  return (
    <section className="flex flex-col gap-3">
      <div>
        <SectionHeading>{title}</SectionHeading>
        {note && <p className="text-ink-600 text-sm">{note}</p>}
      </div>
      {children}
    </section>
  )
}

function MemberFilter(props: { userId: string }) {
  const user = useDisplayUserById(props.userId)
  return (
    <Row className="text-ink-600 items-center gap-2 text-sm">
      <span>
        Showing one member: <strong>{user ? `@${user.username}` : props.userId}</strong>
      </span>
      <Link
        href="/admin/analytics"
        className="text-primary-700 inline-flex min-h-11 items-center hover:underline"
      >
        Show everyone
      </Link>
    </Row>
  )
}

function Failed(props: { message: string; retry: () => void }) {
  return (
    <div
      className="bg-canvas-50 flex flex-col items-start gap-2 rounded-lg p-4 text-sm"
      role="alert"
    >
      <span>The report couldn't be loaded.</span>
      <span className="text-ink-600">{props.message}</span>
      <Button size="xs" color="gray-outline" onClick={props.retry}>
        Retry
      </Button>
    </div>
  )
}

function Unavailable(props: {
  report: Extract<AnalyticsReport, { available: false }>
  retry: () => void
}) {
  const { report, retry } = props
  return (
    <div className="bg-canvas-50 rounded-lg p-4 text-sm" role="status">
      {report.reason === 'unbound' ? (
        <>
          Analytics are read from Cloudflare through the <code>ANALYTICS_SQL</code> binding, which a
          deployed Worker has and local development doesn't.
        </>
      ) : (
        <>
          Cloudflare's Analytics SQL API didn't answer the query.
          {report.message && <span className="text-ink-600 block pt-1">{report.message}</span>}
          <Button className="mt-2" size="xs" color="gray-outline" onClick={retry}>
            Retry
          </Button>
        </>
      )}
    </div>
  )
}
