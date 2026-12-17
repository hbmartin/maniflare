import { ChevronRightIcon } from '@heroicons/react/20/solid'
import Link from 'next/link'
import { useState } from 'react'

import type { APIResponse } from 'common/api/schema'
import { adminOnly } from 'web/components/admin/admin-only'
import { DangerAction, DangerZone } from 'web/components/admin/danger-zone'
import { Button } from 'web/components/buttons/button'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SectionHeading } from 'web/components/layout/section-heading'
import { SEO } from 'web/components/SEO'
import { api } from 'web/lib/api/api'

type Status = APIResponse<'get-system-trading-status'>

export const getServerSideProps = adminOnly<{ initial: Status | null }>(async (_ctx, api) => ({
  props: { initial: await api('get-system-trading-status', {}).catch(() => null) },
}))

type Card = { title: string; description: string; href: string }

const SECTIONS: { title: string; cards: Card[] }[] = [
  {
    title: 'Members',
    cards: [
      {
        title: 'Members',
        description: 'Find a member: their details, Balance, Invitation, role and status.',
        href: '/admin/members',
      },
      {
        title: 'Invitations',
        description: 'Invite members, resend or revoke Invitations, and choose who may invite.',
        href: '/admin/invitations',
      },
    ],
  },
  {
    title: 'Mana',
    cards: [
      {
        title: 'Transactions',
        description: 'Every movement of mana, by member, kind and date.',
        href: '/admin/txns',
      },
      {
        title: 'Manalinks',
        description: 'Links that pay mana to the member who claims them.',
        href: '/admin/manalinks',
      },
    ],
  },
  {
    title: 'Operations',
    cards: [
      {
        title: 'Scheduled jobs',
        description: 'When each job last ran, what failed, and a button to run one now.',
        href: '/admin/jobs',
      },
      {
        title: 'Activity statistics',
        description: 'Members, Invitations, mana and activity over the last day, week and month.',
        href: '/admin/stats',
      },
      {
        title: 'Analytics',
        description: 'Events, API and page health, jobs, emails and live updates.',
        href: '/admin/analytics',
      },
    ],
  },
  {
    title: 'Development',
    cards: [
      {
        title: 'Design system',
        description: 'The colours, buttons, fields and other parts pages are built from.',
        href: '/styles',
      },
    ],
  },
]

export default function AdminPage(props: { initial: Status | null }) {
  return (
    <Page trackPageView="admin page">
      <SEO title="Admin" description="Run the club: members, mana and operations." url="/admin" />
      <div className="flex flex-col gap-8 px-4 pb-10 lg:px-8">
        <PageHeader title="Admin" className="pb-0" />
        {SECTIONS.map((section) => (
          <section key={section.title} className="flex flex-col gap-3">
            <SectionHeading>{section.title}</SectionHeading>
            <ul className="flex flex-col gap-3">
              {section.cards.map((card) => (
                <li key={card.href}>
                  <AdminCard {...card} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        <ClubDangerZone initial={props.initial} />
      </div>
    </Page>
  )
}

function AdminCard(props: Card) {
  const { title, description, href } = props
  return (
    <Link
      href={href}
      prefetch={false}
      className="border-ink-300 bg-canvas-0 hover:bg-ink-100 flex items-center gap-3 rounded-lg border px-4 py-3 transition-colors"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-lg font-semibold">{title}</span>
        <span className="text-ink-700">{description}</span>
      </span>
      <ChevronRightIcon className="text-ink-500 h-5 w-5 shrink-0" aria-hidden />
    </Link>
  )
}

const SWITCHES = {
  MANA: {
    title: 'Betting',
    on: 'Members can bet and sell.',
    off: 'No member can bet or sell until you turn it back on.',
  },
  LOAN: {
    title: 'Loans',
    on: 'Members can take Loans.',
    off: 'No member can take a Loan until you turn them back on.',
  },
} as const

/** The club-wide switches and the refresh, each asking first. */
function ClubDangerZone(props: { initial: Status | null }) {
  const [status, setStatus] = useState(props.initial)
  const [checking, setChecking] = useState(false)
  const [refresh, setRefresh] = useState<string>()

  const check = async () => {
    setChecking(true)
    try {
      setStatus(await api('get-system-trading-status', {}))
    } catch {
      setStatus(null)
    } finally {
      setChecking(false)
    }
  }

  const toggle = async (token: keyof Status) => {
    try {
      const result = await api('toggle-system-trading-status', { token })
      setStatus((prev) => prev && { ...prev, [token]: result.status })
    } catch {
      // An interrupted write may have reached the server: read it again.
      setStatus(null)
      await check()
    }
  }

  return (
    <DangerZone description="These change the club for everyone at once.">
      {status ? (
        (['MANA', 'LOAN'] as const).map((token) => {
          const { title, on, off } = SWITCHES[token]
          const enabled = status[token]
          const noun = title.toLowerCase()
          return (
            <DangerAction
              key={token}
              title={title}
              description={
                <>
                  <span className="font-semibold">
                    {title}: {enabled ? 'on' : 'off'}
                  </span>
                  . {enabled ? on : off}
                </>
              }
              action={enabled ? `Turn off ${noun}` : `Turn on ${noun}`}
              color={enabled ? 'red' : 'gray-outline'}
              confirm={{
                title: enabled
                  ? `Turn off ${noun} for the whole club?`
                  : `Turn ${noun} back on for the whole club?`,
                body: enabled ? off : on,
              }}
              onConfirm={() => toggle(token)}
            />
          )
        })
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 py-4" role="status">
          <span className="text-ink-700">
            {checking
              ? 'Checking betting and loans…'
              : 'Couldn’t confirm whether betting and loans are on.'}
          </span>
          <Button color="gray-outline" loading={checking} onClick={check}>
            Check again
          </Button>
        </div>
      )}
      <DangerAction
        title="Refresh all clients"
        description="Reloads the app for every member connected now, to pick up a new version."
        action="Refresh all clients"
        confirm={{
          title: 'Reload the app for everyone connected?',
          body: 'Anything a member is typing and hasn’t saved, like a comment, is lost.',
        }}
        onConfirm={async () => {
          setRefresh(undefined)
          try {
            await api('refresh-all-clients', {})
            setRefresh('Refresh sent.')
          } catch {
            setRefresh('Couldn’t send the refresh. Try again.')
          }
        }}
        status={refresh}
      />
    </DangerZone>
  )
}
