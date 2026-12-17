import { orderBy } from 'lodash'
import Link from 'next/link'
import { type ReactNode, useState } from 'react'

import {
  invitationStatus,
  nominationStatus,
  type Invitation,
  type InvitationNomination,
} from 'common/invitation'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { useDisplayUserById } from 'web/hooks/use-users'
import { api } from 'web/lib/api/api'
import { deliveryMessage, retryAtFrom } from './delivery-message'
import { useRetryText } from './use-retry-text'
import { useRowAction } from './use-row-action'

// The Invitations and Nominations a User made, newest first. Pending ones
// can be revoked or withdrawn, whatever the policy is now.

export function MyInvitations(props: {
  invitations: Invitation[]
  nominations: InvitationNomination[]
  canResend: boolean
  onChange: () => void
}) {
  const { invitations, nominations, canResend, onChange } = props
  const items = orderBy(
    [
      ...invitations.map((invitation) => ({
        kind: 'invitation' as const,
        invitation,
        createdTime: invitation.createdTime,
      })),
      ...nominations.map((nomination) => ({
        kind: 'nomination' as const,
        nomination,
        createdTime: nomination.createdTime,
      })),
    ],
    'createdTime',
    'desc'
  )

  if (!items.length)
    return (
      <p className="text-ink-600 py-4">
        You haven’t invited anyone yet. Invitations you send show here, with who has joined.
      </p>
    )

  return (
    <ul className="divide-ink-200 divide-y">
      {items.map((item) =>
        item.kind === 'invitation' ? (
          <MyInvitationRow
            key={item.invitation.id}
            invitation={item.invitation}
            canResend={canResend}
            onChange={onChange}
          />
        ) : (
          <MyNominationRow
            key={item.nomination.id}
            nomination={item.nomination}
            onChange={onChange}
          />
        )
      )}
    </ul>
  )
}

function MyInvitationRow(props: {
  invitation: Invitation
  canResend: boolean
  onChange: () => void
}) {
  const { invitation, canResend, onChange } = props
  const status = invitationStatus(invitation)
  const { busy, message, act } = useRowAction(onChange)
  // A cooldown's refusal names when it ends, kept current while it shows.
  const [retryAt, setRetryAt] = useState<number>()
  const retryText = useRetryText(retryAt)
  const run = (action: () => Promise<string | void>) => {
    setRetryAt(undefined)
    return act(action)
  }
  const resend = () =>
    run(async () => {
      try {
        return deliveryMessage(await api('resend-my-invitation', { id: invitation.id }))
      } catch (error) {
        const at = retryAtFrom(error)
        if (!at) throw error
        setRetryAt(at)
      }
    })
  return (
    <ItemRow
      email={invitation.email}
      detail={status === 'accepted' ? <Joined userId={invitation.acceptedUserId} /> : status}
      message={retryText ? `You can resend ${retryText}.` : message}
    >
      {status === 'pending' && (
        <>
          {canResend && (
            <Button
              size="sm"
              color="gray-outline"
              className="min-h-11 lg:min-h-0"
              aria-label={`Re-send ${invitation.email}`}
              disabled={busy}
              onClick={resend}
            >
              Re-send
            </Button>
          )}
          <Button
            size="sm"
            color="gray-outline"
            className="min-h-11 lg:min-h-0"
            aria-label={`Revoke ${invitation.email}`}
            disabled={busy}
            onClick={() =>
              run(async () => {
                await api('revoke-my-invitation', { id: invitation.id })
              })
            }
          >
            Revoke
          </Button>
        </>
      )}
    </ItemRow>
  )
}

function MyNominationRow(props: { nomination: InvitationNomination; onChange: () => void }) {
  const { nomination, onChange } = props
  const status = nominationStatus(nomination)
  const { busy, message, act } = useRowAction(onChange)
  return (
    <ItemRow
      email={nomination.email}
      detail={status === 'pending' ? 'nominated, awaiting an Admin' : status}
      message={message}
    >
      {status === 'pending' && (
        <Button
          size="sm"
          color="gray-outline"
          className="min-h-11 lg:min-h-0"
          aria-label={`Withdraw ${nomination.email}`}
          disabled={busy}
          onClick={() =>
            act(async () => {
              await api('withdraw-nomination', { id: nomination.id })
            })
          }
        >
          Withdraw
        </Button>
      )}
    </ItemRow>
  )
}

function ItemRow(props: {
  email: string
  detail: ReactNode
  message?: string
  children?: ReactNode
}) {
  const { email, detail, message, children } = props
  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <Col className="min-w-0 grow">
        <span className="text-ink-900 wrap-anywhere">{email}</span>
        <span className="text-ink-600 text-sm">{detail}</span>
        {message && (
          <span role="status" className="text-ink-600 text-sm">
            {message}
          </span>
        )}
      </Col>
      {children}
    </li>
  )
}

/** "joined as Ann", linking to the profile of the Member the invitation became. */
export function Joined(props: { userId: string | null }) {
  const user = useDisplayUserById(props.userId ?? undefined)
  if (!user) return <>joined</>
  return (
    <>
      joined as{' '}
      <Link href={'/' + user.username} className="text-primary-700 font-semibold hover:underline">
        {user.name}
      </Link>
    </>
  )
}
