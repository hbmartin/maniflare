import { FormEvent, useState } from 'react'
import { orderBy } from 'lodash'

import { invitationStatus, type Invitation } from 'common/invitation'
import { Button } from 'web/components/buttons/button'
import { AdminNominations } from 'web/components/invitations/admin-nominations'
import { deliveryMessage } from 'web/components/invitations/delivery-message'
import { InvitationSettingsForm } from 'web/components/invitations/invitation-settings-form'
import { MadeBy } from 'web/components/invitations/made-by'
import { useRowAction } from 'web/components/invitations/use-row-action'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { Row } from 'web/components/layout/row'
import { NoSEO } from 'web/components/NoSEO'
import { Input } from 'web/components/widgets/input'
import { Subtitle } from 'web/components/widgets/subtitle'
import { Title } from 'web/components/widgets/title'
import { useAdmin } from 'web/hooks/use-admin'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { api } from 'web/lib/api/api'
import { STARTING_BALANCE } from 'common/economy'

// Admins invite people by email. An invitee signs in with a code sent to
// that email and picks a username; the Invitation sets their starting mana
// and any role. Invitations don't expire; an Admin can revoke or re-send one.
// Admins also choose who else may invite (ADR 0006) and decide the
// Nominations Users make under the approval policy.

export default function InvitationsPage() {
  const isAdmin = useAdmin()
  const { data, refresh } = useAPIGetter(
    'admin-invitations',
    isAdmin ? {} : undefined
  )
  const settings = useAPIGetter(
    'get-invitation-settings',
    isAdmin ? {} : undefined
  )
  const nominations = useAPIGetter(
    'admin-nominations',
    isAdmin ? {} : undefined
  )
  if (!isAdmin) return <></>
  const invitations = orderBy(data ?? [], 'createdTime', 'desc')
  const showNominations =
    settings.data?.policy === 'approval' ||
    (nominations.data ?? []).some((n) => !n.decidedTime)
  const refreshAll = () => {
    refresh()
    nominations.refresh()
  }

  return (
    <Page trackPageView={'admin invitations page'}>
      <NoSEO />
      <Col className="mx-auto w-full max-w-3xl gap-6 px-4">
        <Title>Invitations</Title>
        <InvitationSettingsForm
          settings={settings.data}
          onSaved={settings.refresh}
        />
        {showNominations && (
          <Col>
            <Subtitle>Nominations</Subtitle>
            <AdminNominations
              nominations={nominations.data ?? []}
              onChange={refreshAll}
            />
          </Col>
        )}
        <AdminInviteForm onInvited={refresh} />
        <Col className="divide-ink-200 divide-y">
          {invitations.map((invitation) => (
            <InvitationRow
              key={invitation.id}
              invitation={invitation}
              onChange={refresh}
            />
          ))}
          {data && !invitations.length && (
            <p className="text-ink-500 py-4">No invitations yet.</p>
          )}
        </Col>
      </Col>
    </Page>
  )
}

function AdminInviteForm(props: { onInvited: () => void }) {
  const [email, setEmail] = useState('')
  const [startingMana, setStartingMana] = useState(String(STARTING_BALANCE))
  const [role, setRole] = useState<'' | 'admin' | 'mod'>('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()

  const invite = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMessage(undefined)
    try {
      const invitation = await api('admin-create-invitation', {
        email: email.trim(),
        startingMana: Number(startingMana),
        role: role || undefined,
        send: true,
      })
      setMessage(deliveryMessage(invitation))
      setEmail('')
      props.onInvited()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not invite')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={invite}>
      <Col className="@container bg-canvas-0 gap-3 rounded-lg p-4 shadow-sm">
        <div className="@xl:grid-cols-[minmax(0,1fr)_8rem_7rem_auto] grid grid-cols-1 items-end gap-3">
          <label className="text-ink-700 flex min-w-0 flex-col gap-1 text-sm">
            Email
            <Input
              className="w-full min-w-0"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="text-ink-700 flex min-w-0 flex-col gap-1 text-sm">
            Starting mana
            <Input
              className="w-full min-w-0"
              type="number"
              min={0}
              required
              value={startingMana}
              onChange={(e) => setStartingMana(e.target.value)}
            />
          </label>
          <label className="text-ink-700 flex min-w-0 flex-col gap-1 text-sm">
            Role
            <select
              className="border-ink-300 bg-canvas-0 h-12 w-full min-w-0 rounded-md border pl-3 pr-8"
              value={role}
              onChange={(e) => setRole(e.target.value as typeof role)}
            >
              <option value="">Member</option>
              <option value="mod">Mod</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          <Button
            type="submit"
            size="xl"
            className="h-12"
            loading={busy}
            disabled={!email}
          >
            Invite
          </Button>
        </div>
        {message && (
          <p role="status" className="text-ink-600 text-sm">
            {message}
          </p>
        )}
      </Col>
    </form>
  )
}

function InvitationRow(props: {
  invitation: Invitation
  onChange: () => void
}) {
  const { invitation, onChange } = props
  const status = invitationStatus(invitation)
  const { busy, message, act } = useRowAction(onChange)

  return (
    <Row className="items-center gap-3 py-3">
      <Col className="grow">
        <span className="text-ink-900">{invitation.email}</span>
        <span className="text-ink-500 text-xs">
          {status}
          {invitation.role ? ` · ${invitation.role}` : ''} · Ṁ
          {invitation.startingMana}
          {invitation.lastSentTime
            ? ` · sent ${new Date(invitation.lastSentTime).toLocaleString()}`
            : ''}
          {invitation.invitedById && (
            <>
              {' · '}
              <MadeBy userId={invitation.invitedById} verb="invited" />
            </>
          )}
        </span>
        {message && (
          <span role="status" className="text-ink-600 text-xs">
            {message}
          </span>
        )}
      </Col>
      {status === 'pending' && (
        <>
          <Button
            size="xs"
            color="gray-outline"
            disabled={busy}
            onClick={() =>
              act(async () => {
                const { deliveryStatus } = await api('admin-send-invitation', {
                  id: invitation.id,
                })
                return deliveryStatus === 'logged'
                  ? 'Invitation email written to Workers Logs.'
                  : 'Invitation email sent.'
              })
            }
          >
            Re-send
          </Button>
          <Button
            size="xs"
            color="red-outline"
            disabled={busy}
            onClick={() =>
              act(async () => {
                await api('admin-revoke-invitation', { id: invitation.id })
              })
            }
          >
            Revoke
          </Button>
        </>
      )}
    </Row>
  )
}
