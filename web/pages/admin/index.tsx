import { ExternalLinkIcon } from '@heroicons/react/solid'
import Link from 'next/link'
import { useEffect, useState } from 'react'

import { Button } from 'web/components/buttons/button'
import { Page } from 'web/components/layout/page'
import { Row } from 'web/components/layout/row'
import { NoSEO } from 'web/components/NoSEO'
import ShortToggle from 'web/components/widgets/short-toggle'
import { Title } from 'web/components/widgets/title'
import { ModActionTag } from 'web/components/moderation/mod-action'
import { useAdmin } from 'web/hooks/use-admin'
import { useRedirectIfSignedOut } from 'web/hooks/use-redirect-if-signed-out'
import { api } from 'web/lib/api/api'
import { db } from 'web/lib/supabase/db'
import { Card } from 'web/components/widgets/card'

export default function AdminPage() {
  useRedirectIfSignedOut()
  const isAdmin = useAdmin()
  const [manaStatus, setManaStatus] = useState(true)
  const [loanStatus, setLoanStatus] = useState(true)
  const [togglesEnabled, setTogglesEnabled] = useState(false)

  useEffect(() => {
    db.from('system_trading_status')
      .select('*')
      .then((result) => {
        const statuses = result.data ?? []
        setManaStatus(statuses.find((s) => s.token === 'MANA')?.status ?? true)
        setLoanStatus(statuses.find((s) => s.token === 'LOAN')?.status ?? true)
      })
  }, [])

  const toggleStatus = async (token: 'MANA' | 'LOAN') => {
    if (!togglesEnabled) return
    const result = await api('toggle-system-trading-status', { token })
    if (token === 'MANA') {
      setManaStatus(result.status)
    } else {
      setLoanStatus(result.status)
    }
  }

  if (!isAdmin) return <></>

  return (
    <Page trackPageView={'admin page'}>
      <NoSEO />
      <div className="mx-8">
        <Title>
          Admin
          <ModActionTag admin className="ml-2 align-middle" />
        </Title>
        <Row className="mb-4 flex items-center justify-around gap-2 p-2">
          <span> Toggles: {togglesEnabled ? 'Unlocked' : 'Locked'} </span>
          <ShortToggle
            on={togglesEnabled}
            setOn={setTogglesEnabled}
            disabled={false}
          />
          <span>Mana trading: {manaStatus ? 'Enabled' : 'Disabled'}</span>
          <ShortToggle
            on={manaStatus}
            setOn={() => toggleStatus('MANA')}
            disabled={!togglesEnabled}
          />
          <span>Loans: {loanStatus ? 'Enabled' : 'Disabled'}</span>
          <ShortToggle
            on={loanStatus}
            setOn={() => toggleStatus('LOAN')}
            disabled={!togglesEnabled}
          />
        </Row>

        <LabCard
          title="🍚 umami"
          href="https://analytics.eu.umami.is/websites/ee5d6afd-5009-405b-a69f-04e3e4e3a685"
        />
        <LabCard
          title="🍥 grafana"
          description="db performance"
          href="https://manifoldmarkets.grafana.net/d/TFZtEJh4k/supabase"
        />
        <LabCard
          title="💤 postgres logs"
          href="https://app.supabase.com/project/pxidrgkatumlvfqaxcll/logs/postgres-logs"
        />
        <LabCard title="🎨 design system" href="/styles" />
        <LabCard title="🌑 test new user" href="/admin/test-user" />
        <LabCard title="👤 update user" href="/admin/update-user" />
        <LabCard
          title="👤 user info & account management"
          href="/admin/user-info"
        />
        <LabCard title="💸 transactions" href="/admin/txns" />
        <Row className="gap-2">
          <Button onClick={() => api('refresh-all-clients', {})}>
            Refresh all clients
          </Button>
        </Row>
      </div>
    </Page>
  )
}

const LabCard = (props: {
  title: string
  description?: string
  href: string
}) => {
  const { title, description, href } = props
  const external = !href.startsWith('/')

  return (
    <Link
      href={href}
      target={external ? '_blank' : undefined}
      className="mb-4 block"
    >
      <Card className="hover:text-primary-800 hover:bg-primary-100 flex flex-col gap-2 px-4 py-3">
        <div className="flex items-center justify-between">
          <Row className="items-center gap-2 text-lg font-semibold">
            {title}
          </Row>
          {external && (
            <ExternalLinkIcon className="ml-auto inline-block h-4 w-4" />
          )}
        </div>
        {description && <p className="text-ink-600">{description}</p>}
      </Card>
    </Link>
  )
}
