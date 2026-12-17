import { ArrowTopRightOnSquareIcon } from '@heroicons/react/20/solid'
import Link from 'next/link'
import { useState } from 'react'

import type { APIResponse } from 'common/api/schema'
import { Button } from 'web/components/buttons/button'
import { Page } from 'web/components/layout/page'
import { Row } from 'web/components/layout/row'
import { NoSEO } from 'web/components/NoSEO'
import ShortToggle from 'web/components/widgets/short-toggle'
import { Title } from 'web/components/widgets/title'
import { ModActionTag } from 'web/components/moderation/mod-action'
import { useAdmin } from 'web/hooks/use-admin'
import { api } from 'web/lib/api/api'
import { withServerApi } from 'web/lib/api/server-api'
import { Card } from 'web/components/widgets/card'

export const getServerSideProps = withServerApi(async (_ctx, api) => {
  const user = await api('me', {})
  if (user.role !== 'admin') return { redirect: { destination: '/', permanent: false } }
  const initial = await api('get-system-trading-status', {}).catch(() => null)
  return { props: { auth: user, initial } }
})

type Status = APIResponse<'get-system-trading-status'>

export default function AdminPage({ initial }: { initial: Status | null }) {
  const isAdmin = useAdmin()
  if (!isAdmin) return null
  return (
    <Page trackPageView="admin page">
      <NoSEO />
      <div className="px-4 pt-4 sm:px-8">
        <Title>
          Admin
          <ModActionTag admin className="ml-2 align-middle" />
        </Title>
        <h2 className="mb-3 text-xl font-bold">Members</h2>
        <LabCard
          title="Invitations"
          description="Invite members, resend or revoke invitations"
          href="/admin/invitations"
        />
        <LabCard title="Member details and status" href="/admin/user-info" />
        <LabCard title="Edit a profile" href="/admin/update-user" />
        <h2 className="mb-3 text-xl font-bold">Mana and operations</h2>
        <SystemControls initial={initial} />
        <LabCard title="Transactions" href="/admin/txns" />
        <LabCard
          title="Manalinks"
          description="Links that pay mana to the member who claims them"
          href="/admin/manalinks"
        />
        <LabCard
          title="Scheduled jobs"
          description="Last runs, failures and manual runs"
          href="/admin/jobs"
        />
        <LabCard title="Activity statistics" href="/admin/stats" />
        <LabCard
          title="Analytics"
          description="Events, API and page health, jobs, emails and live updates"
          href="/admin/analytics"
        />
        <RefreshClients />
        <h2 className="mb-3 text-xl font-bold">Development</h2>
        <LabCard title="Design system" href="/styles" />
      </div>
    </Page>
  )
}

function SystemControls({ initial }: { initial: Status | null }) {
  const [status, setStatus] = useState(initial)
  const [unlocked, setUnlocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const update = async (token?: keyof Status) => {
    if (busy || (token && !unlocked)) return
    setBusy(true)
    try {
      if (token && status) {
        const result = await api('toggle-system-trading-status', { token })
        setStatus({ ...status, [token]: result.status })
      } else {
        setStatus(await api('get-system-trading-status', {}))
      }
    } catch {
      // An interrupted write may have reached the server. Read before retrying.
      setStatus(null)
      setUnlocked(false)
    } finally {
      setBusy(false)
    }
  }
  if (!status)
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2" role="status">
        {busy ? 'Checking betting and loans…' : 'Couldn’t confirm betting and loan status.'}
        <Button disabled={busy} onClick={() => update()}>
          Check again
        </Button>
      </div>
    )
  return (
    <div className="border-ink-200 divide-ink-200 mb-4 divide-y rounded-xl border px-4">
      <Row className="items-center justify-between gap-2 py-3">
        <span className="font-semibold">Controls {unlocked ? 'unlocked' : 'locked'}</span>
        <ShortToggle
          ariaLabel="Unlock betting and loan controls"
          on={unlocked}
          setOn={setUnlocked}
          disabled={busy}
        />
      </Row>
      {(['MANA', 'LOAN'] as const).map((token) => {
        const label = token === 'MANA' ? 'Betting' : 'Loans'
        return (
          <Row key={token} className="items-center justify-between gap-2 py-3">
            <span role="status">
              {label}: {status[token] ? 'Enabled' : 'Disabled'}
            </span>
            <ShortToggle
              ariaLabel={label}
              on={status[token]}
              setOn={() => update(token)}
              disabled={!unlocked || busy}
            />
          </Row>
        )
      })}
    </div>
  )
}

function RefreshClients() {
  const [state, setState] = useState<'idle' | 'pending' | 'success' | 'error'>('idle')
  async function refresh() {
    if (
      state === 'pending' ||
      !window.confirm('Reload the app for all connected members? They may lose unsaved changes.')
    )
      return
    setState('pending')
    try {
      await api('refresh-all-clients', {})
      setState('success')
    } catch {
      setState('error')
    }
  }
  return (
    <div className="mb-6">
      <Button onClick={refresh} color="gray-outline" disabled={state === 'pending'}>
        Refresh all clients
      </Button>
      <p role="status" className="text-ink-700 mt-2 text-sm">
        {
          {
            idle: 'Reloads the app for everyone currently connected.',
            pending: 'Sending refresh request…',
            success: 'Refresh request sent.',
            error: 'Couldn’t send the refresh request.',
          }[state]
        }
      </p>
    </div>
  )
}

const LabCard = (props: { title: string; description?: string; href: string }) => {
  const { title, description, href } = props
  const external = !href.startsWith('/')

  return (
    <Link href={href} target={external ? '_blank' : undefined} className="mb-4 block">
      <Card className="hover:text-primary-800 hover:bg-primary-100 flex flex-col gap-2 px-4 py-3">
        <div className="flex items-center justify-between">
          <Row className="items-center gap-2 text-lg font-semibold">{title}</Row>
          {external && <ArrowTopRightOnSquareIcon className="ml-auto inline-block h-4 w-4" />}
        </div>
        {description && <p className="text-ink-600">{description}</p>}
      </Card>
    </Link>
  )
}
