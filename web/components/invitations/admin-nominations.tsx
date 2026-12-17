import { orderBy } from 'lodash'

import { nominationStatus, type InvitationNomination } from 'common/invitation'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { api } from 'web/lib/api/api'
import { deliveryMessage } from './delivery-message'
import { MadeBy } from './made-by'
import { useRowAction } from './use-row-action'

// Users' Nominations, pending first, for an Admin to approve (which invites
// the email in the nominator's name) or decline.

export function AdminNominations(props: {
  nominations: InvitationNomination[]
  onChange: () => void
}) {
  const { nominations, onChange } = props
  const sorted = orderBy(
    nominations,
    [(n) => (n.decidedTime ? 1 : 0), 'createdTime'],
    ['asc', 'desc']
  )
  if (!sorted.length) return <p className="text-ink-600 py-4">No nominations yet.</p>
  return (
    <Col className="divide-ink-200 divide-y">
      {sorted.map((nomination) => (
        <NominationRow key={nomination.id} nomination={nomination} onChange={onChange} />
      ))}
    </Col>
  )
}

function NominationRow(props: { nomination: InvitationNomination; onChange: () => void }) {
  const { nomination, onChange } = props
  const status = nominationStatus(nomination)
  const { busy, message, act } = useRowAction(onChange)
  const decide = (decision: 'approved' | 'declined') =>
    act(async () => {
      const { invitation } = await api('admin-decide-nomination', {
        id: nomination.id,
        decision,
      })
      return invitation ? deliveryMessage(invitation) : undefined
    })

  return (
    <Row className="flex-wrap items-center gap-3 py-3">
      <Col className="min-w-0 grow">
        <span className="text-ink-900 wrap-anywhere">{nomination.email}</span>
        <span className="text-ink-600 text-sm">
          {status} · <MadeBy userId={nomination.nominatedById} verb="nominated" />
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
            color="indigo"
            className="min-h-11 lg:min-h-0"
            aria-label={`Approve ${nomination.email}`}
            disabled={busy}
            onClick={() => decide('approved')}
          >
            Approve
          </Button>
          <Button
            size="sm"
            color="gray-outline"
            className="min-h-11 lg:min-h-0"
            aria-label={`Decline ${nomination.email}`}
            disabled={busy}
            onClick={() => decide('declined')}
          >
            Decline
          </Button>
        </>
      )}
    </Row>
  )
}
