import clsx from 'clsx'
import Link from 'next/link'
import { ReactNode } from 'react'

import { InviteBanner } from 'web/components/club/invite-banner'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SEO } from 'web/components/SEO'
import { useAPIGetter } from 'web/hooks/use-api-getter'

const CLUB_TABS = [
  { tab: 'activity', label: 'Activity', href: '/club' },
  { tab: 'leaderboard', label: 'Leaderboard', href: '/club/leaderboard' },
  { tab: 'calibration', label: 'Club calibration', href: '/club/calibration' },
  { tab: 'leagues', label: 'Leagues', href: '/club/leagues' },
] as const
type ClubTab = (typeof CLUB_TABS)[number]['tab']

/**
 * The Club page: its heading, the Invite banner and its tabs, each tab at its
 * own address, around the tab's content.
 */
export function ClubPage(props: {
  tab: ClubTab
  description: string
  /** The address to share, when it is more than the tab's. */
  url?: string
  children: ReactNode
}) {
  const { tab, description, url, children } = props
  const current = CLUB_TABS.find((t) => t.tab === tab) ?? CLUB_TABS[0]
  return (
    <Page trackPageView={`club ${tab}`} width="wide">
      <SEO
        title={tab === 'activity' ? 'Club' : `${current.label} · Club`}
        description={description}
        url={url ?? current.href}
      />
      <div className="flex w-full flex-col gap-4 px-4 pb-8 lg:px-8">
        <PageHeader title="Club" className="pb-0">
          <ClubLinks />
        </PageHeader>
        <InviteBanner />
        <ClubTabs tab={tab} />
        {children}
      </div>
    </Page>
  )
}

const NO_PROPS = {}

/** The Club's other places: the topics directory, and today's Predictle. */
function ClubLinks() {
  const { data: puzzle } = useAPIGetter('get-predictle-markets', NO_PROPS)
  const linkClass =
    'text-primary-700 inline-flex min-h-11 items-center font-semibold hover:underline'
  return (
    <div className="flex gap-4 text-sm">
      <Link href="/?t=Topics" prefetch={false} className={linkClass}>
        Topics
      </Link>
      {!!puzzle?.markets.length && (
        <Link href="/predictle" prefetch={false} className={linkClass}>
          Predictle
        </Link>
      )}
    </div>
  )
}

function ClubTabs(props: { tab: ClubTab }) {
  const { tab } = props
  return (
    <nav
      aria-label="Club"
      className="border-ink-200 -mx-4 overflow-x-auto border-b px-4 lg:mx-0 lg:px-0"
    >
      <ul className="-mb-px flex gap-1">
        {CLUB_TABS.map((t) => {
          const selected = t.tab === tab
          return (
            <li key={t.tab} className="shrink-0">
              <Link
                href={t.href}
                // Each tab's code loads on hover, not with the tab shown.
                prefetch={false}
                aria-current={selected ? 'page' : undefined}
                className={clsx(
                  'inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm font-semibold transition-colors',
                  selected
                    ? 'border-primary-600 text-primary-700'
                    : 'text-ink-600 hover:text-ink-900 border-transparent'
                )}
              >
                {t.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
