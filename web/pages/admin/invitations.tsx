import { FormEvent, useEffect, useRef, useState } from 'react'
import { orderBy } from 'lodash'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { useEvent } from 'client-common/hooks/use-event'
import { invitationStatus, type Invitation, type InvitationNomination } from 'common/invitation'
import type { Notification } from 'common/notification'
import { Button } from 'web/components/buttons/button'
import { AdminNominations } from 'web/components/invitations/admin-nominations'
import { deliveryMessage } from 'web/components/invitations/delivery-message'
import { InvitationSettingsForm } from 'web/components/invitations/invitation-settings-form'
import { MadeBy } from 'web/components/invitations/made-by'
import { Joined } from 'web/components/invitations/my-invitations'
import { useRowAction } from 'web/components/invitations/use-row-action'
import { Col } from 'web/components/layout/col'
import { Page } from 'web/components/layout/page'
import { PageHeader } from 'web/components/layout/page-header'
import { SectionHeading } from 'web/components/layout/section-heading'
import { Row } from 'web/components/layout/row'
import { emailError, TextField } from 'web/components/widgets/text-field'
import { SEO } from 'web/components/SEO'
import { DateTime } from 'web/components/widgets/date-time'
import { Input } from 'web/components/widgets/input'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import { STARTING_BALANCE } from 'common/economy'
import { formatMoney } from 'common/util/format'

// Admins invite people by email. An invitee signs in with a code sent to
// that email and picks a username; the Invitation sets their starting mana
// and any role. Invitations don't expire; an Admin can revoke or re-send one.
// Admins also choose who else may invite (ADR 0006) and decide the
// Nominations Users make under the approval policy.

export default function InvitationsPage() {
  const user = useUser()
  const isAdmin = user?.role === 'admin'
  const { data, refresh } = useAPIGetter('admin-invitations', isAdmin ? {} : undefined)
  const settings = useAPIGetter('get-invitation-settings', isAdmin ? {} : undefined)
  const [nominations, setNominations] = useState<InvitationNomination[]>()
  const [nominationsError, setNominationsError] = useState(false)
  const [loadingNominations, setLoadingNominations] = useState(false)
  const nominationsRequest = useRef(0)

  const refreshNominations = useEvent(async () => {
    if (!isAdmin) return
    const request = ++nominationsRequest.current
    setLoadingNominations(true)
    setNominationsError(false)
    try {
      const fresh = await api('admin-nominations', {})
      if (request === nominationsRequest.current) setNominations(fresh)
    } catch {
      if (request === nominationsRequest.current) setNominationsError(true)
    } finally {
      if (request === nominationsRequest.current) setLoadingNominations(false)
    }
  })

  const refreshSettings = useEvent(settings.refresh)
  const adminId = isAdmin ? user?.id : undefined
  useEffect(() => {
    if (!adminId) return
    setNominations(undefined)
    const refreshOnEntry = () => {
      if (!document.hidden) {
        void refreshNominations()
        void refreshSettings()
      }
    }
    refreshOnEntry()
    document.addEventListener('visibilitychange', refreshOnEntry)
    return () => {
      document.removeEventListener('visibilitychange', refreshOnEntry)
      ++nominationsRequest.current
    }
  }, [adminId, refreshNominations, refreshSettings])

  useApiSubscription({
    enabled: !!adminId,
    topics: adminId ? [`user-notifications/${adminId}`] : [],
    onBroadcast: ({ data }) => {
      const notification = data.notification as Notification | undefined
      if (notification?.reason === 'invitation_nominated') void refreshNominations()
    },
  })

  if (!isAdmin) return <></>
  const invitations = orderBy(data ?? [], 'createdTime', 'desc')
  const refreshAll = () => {
    void refresh()
    void refreshNominations()
  }

  return (
    <Page trackPageView={'admin invitations page'}>
      <SEO
        title="Invitations"
        description="Invite members, resend or revoke invitations."
        url="/admin/invitations"
      />
      <Col className="w-full gap-6 px-4 pb-10 lg:px-8">
        <PageHeader title="Invitations" className="pb-0" />
        <InvitationSettingsForm
          settings={settings.data}
          onSaved={(saved) => {
            settings.setData(saved)
            void settings.refresh()
          }}
        />
        <Col>
          <Row className="items-center justify-between gap-3">
            <SectionHeading>Nominations</SectionHeading>
            <Button
              size="xs"
              color="gray-outline"
              loading={loadingNominations}
              onClick={refreshNominations}
            >
              Refresh nominations
            </Button>
          </Row>
          {nominationsError && (
            <p className="text-ink-600 py-2" role="status">
              Could not refresh nominations.
            </p>
          )}
          {nominations && <AdminNominations nominations={nominations} onChange={refreshAll} />}
        </Col>
        <AdminInviteForm onInvited={refresh} />
        <Col className="divide-ink-200 divide-y">
          {invitations.map((invitation) => (
            <InvitationRow key={invitation.id} invitation={invitation} onChange={refresh} />
          ))}
          {data && !invitations.length && <p className="text-ink-600 py-4">No invitations yet.</p>}
        </Col>
      </Col>
    </Page>
  )
}

/** Why a starting amount can't be used, or nothing. */
const manaProblem = (value: string) => {
  const amount = Number(value)
  return value.trim() === '' || !Number.isFinite(amount) || amount < 0
    ? 'Enter a starting amount of 0 or more.'
    : undefined
}

// Errors show once a field is left or the form is sent, never while typing.
function AdminInviteForm(props: { onInvited: () => void }) {
  const [email, setEmail] = useState('')
  const [startingMana, setStartingMana] = useState(String(STARTING_BALANCE))
  const [role, setRole] = useState<'' | 'admin' | 'mod'>('')
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [manaLeft, setManaLeft] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [success, setSuccess] = useState<string>()
  const emailInput = useRef<HTMLInputElement>(null)
  const manaInput = useRef<HTMLInputElement>(null)
  const manaError = manaProblem(startingMana)
  const showManaError = !!manaError && (submitted || manaLeft)

  const invite = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitted(true)
    setSuccess(undefined)
    if (emailError(email)) return emailInput.current?.focus()
    if (manaError) return manaInput.current?.focus()
    setBusy(true)
    setFailure(undefined)
    try {
      const invitation = await api('admin-create-invitation', {
        email: email.trim(),
        startingMana: Number(startingMana),
        role: role || undefined,
        send: true,
      })
      setSuccess(deliveryMessage(invitation))
      setSubmitted(false)
      setEmail('')
      props.onInvited()
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'Could not invite')
    } finally {
      setBusy(false)
    }
  }

  const labelClass = 'text-ink-900 flex min-w-0 flex-col gap-1.5 text-sm font-semibold'
  return (
    <form onSubmit={invite} noValidate>
      <Col className="@container bg-canvas-0 border-ink-200 gap-3 rounded-2xl border p-4">
        <div className="@xl:grid-cols-[minmax(0,1fr)_8rem_7rem_auto] grid grid-cols-1 items-start gap-3">
          <TextField
            inputRef={emailInput}
            type="email"
            label="Email"
            autoComplete="email"
            inputMode="email"
            // As tall as the fields beside it.
            inputClassName="h-12"
            value={email}
            onChange={(value) => {
              setEmail(value)
              setFailure(undefined)
              setSuccess(undefined)
            }}
            error={failure ?? emailError(email)}
            submitted={submitted}
            success={!!success}
            helper={success}
          />
          <label className={labelClass}>
            Starting mana
            <Input
              ref={manaInput}
              className="w-full min-w-0 font-normal"
              type="number"
              inputMode="numeric"
              error={showManaError}
              aria-invalid={showManaError || undefined}
              aria-describedby={showManaError ? 'admin-invite-mana-error' : undefined}
              value={startingMana}
              onChange={(e) => setStartingMana(e.target.value)}
              onBlur={() => setManaLeft(true)}
            />
          </label>
          <label className={labelClass}>
            Role
            <select
              className="border-ink-300 bg-canvas-0 h-12 w-full min-w-0 rounded-md border pl-3 pr-8 font-normal"
              value={role}
              onChange={(e) => setRole(e.target.value as typeof role)}
            >
              <option value="">Member</option>
              <option value="mod">Mod</option>
              <option value="admin">Admin</option>
            </select>
          </label>
          <div className="flex flex-col gap-1.5">
            {/* Lines the button up with the fields beside it. */}
            <span aria-hidden className="@xl:block invisible hidden text-sm font-semibold">
              Invite
            </span>
            <Button type="submit" size="xl" className="h-12" loading={busy}>
              Invite
            </Button>
          </div>
        </div>
        {showManaError && (
          <p id="admin-invite-mana-error" role="alert" className="text-error text-sm">
            {manaError}
          </p>
        )}
      </Col>
    </form>
  )
}

function InvitationRow(props: { invitation: Invitation; onChange: () => void }) {
  const { invitation, onChange } = props
  const status = invitationStatus(invitation)
  const { busy, message, act } = useRowAction(onChange)

  return (
    <Row className="flex-wrap items-center gap-3 py-3" data-testid="admin-invitation-row">
      <Col className="min-w-0 grow">
        <span className="text-ink-900 wrap-anywhere">{invitation.email}</span>
        <span className="text-ink-600 text-sm">
          {status === 'accepted' ? <Joined userId={invitation.acceptedUserId} /> : status}
          {invitation.role ? ` · ${invitation.role}` : ''} · {formatMoney(invitation.startingMana)}
          {invitation.lastSentTime ? (
            <>
              {' · sent '}
              <DateTime time={invitation.lastSentTime} />
            </>
          ) : (
            ''
          )}
          {invitation.invitedById && (
            <>
              {' · '}
              <MadeBy userId={invitation.invitedById} verb="invited" />
            </>
          )}
        </span>
        {message && (
          <span role="status" className="text-ink-600 text-sm">
            {message}
          </span>
        )}
      </Col>
      {status === 'pending' && (
        <>
          <Button
            size="sm"
            color="gray-outline"
            className="min-h-11 lg:min-h-0"
            aria-label={`Re-send ${invitation.email}`}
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
            size="sm"
            color="gray-outline"
            className="min-h-11 lg:min-h-0"
            aria-label={`Revoke ${invitation.email}`}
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
