import { FormEvent, useState } from 'react'

import type { InviteMode } from 'common/invitation'
import { formatMoney } from 'common/util/format'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { Input } from 'web/components/widgets/input'
import { api } from 'web/lib/api/api'
import { deliveryMessage } from './delivery-message'

// A Mod's or User's invite: an Invitation straight away, or a Nomination
// for the Admins to decide, as the caller's mode says. The server decides
// again, so a policy changed meanwhile is what counts.

export function InviteForm(props: {
  mode: Exclude<InviteMode, null>
  startingMana: number
  onInvited: () => void
}) {
  const { mode, startingMana, onInvited } = props
  const nominate = mode === 'nominate'
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMessage(undefined)
    try {
      const created = await api('create-invitation', { email: email.trim() })
      setMessage(
        created.kind === 'nomination'
          ? `Nominated ${created.nomination.email}. An Admin will decide.`
          : deliveryMessage(created.invitation)
      )
      setEmail('')
      onInvited()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not invite')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <Col className="bg-canvas-0 gap-3 rounded-lg p-4 shadow-sm">
        <p className="text-ink-600 text-sm">
          {nominate
            ? 'Nominate someone by email. If an Admin approves, they get an invitation'
            : 'Invite someone by email. They get an invitation'}{' '}
          and start with {formatMoney(startingMana)} when they join.
        </p>
        <Row className="items-end gap-3">
          <label className="text-ink-700 flex min-w-0 grow flex-col gap-1 text-sm">
            Email
            <Input
              className="w-full min-w-0"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <Button
            type="submit"
            size="xl"
            className="h-12"
            loading={busy}
            disabled={!email}
          >
            {nominate ? 'Nominate' : 'Invite'}
          </Button>
        </Row>
        {message && (
          <p role="status" className="text-ink-600 text-sm">
            {message}
          </p>
        )}
      </Col>
    </form>
  )
}
