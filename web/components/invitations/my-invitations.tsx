import { orderBy } from 'lodash'

import {
  invitationStatus,
  nominationStatus,
  type Invitation,
  type InvitationNomination,
} from 'common/invitation'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { APIError, api } from 'web/lib/api/api'
import { deliveryMessage } from './delivery-message'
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
    return <p className="text-ink-500 py-4">You haven't invited anyone yet.</p>

  return (
    <Col className="divide-ink-200 divide-y">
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
    </Col>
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
  const resend = () =>
    act(async () => {
      try {
        return deliveryMessage(
          await api('resend-my-invitation', { id: invitation.id })
        )
      } catch (error) {
        if (error instanceof APIError && error.code === 429) {
          const { retryAt } = (error.details ?? {}) as { retryAt?: number }
          if (retryAt) {
            return `You can resend at ${new Date(retryAt).toLocaleString()}.`
          }
        }
        throw error
      }
    })
  return (
    <ItemRow
      email={invitation.email}
      detail={status === 'accepted' ? 'joined' : status}
      message={message}
    >
      {status === 'pending' && (
        <>
          {canResend && (
            <Button
              size="xs"
              color="gray-outline"
              disabled={busy}
              onClick={resend}
            >
              Re-send
            </Button>
          )}
          <Button
            size="xs"
            color="red-outline"
            disabled={busy}
            onClick={() =>
              act(async () => {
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

function MyNominationRow(props: {
  nomination: InvitationNomination
  onChange: () => void
}) {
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
          size="xs"
          color="gray-outline"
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
  detail: string
  message?: string
  children?: React.ReactNode
}) {
  const { email, detail, message, children } = props
  return (
    <Row className="items-center gap-3 py-3">
      <Col className="grow">
        <span className="text-ink-900">{email}</span>
        <span className="text-ink-500 text-xs">{detail}</span>
        {message && (
          <span role="status" className="text-ink-600 text-xs">
            {message}
          </span>
        )}
      </Col>
      {children}
    </Row>
  )
}
