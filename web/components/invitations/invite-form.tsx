import { FormEvent, useState } from 'react'

import { numberFormat } from 'common/util/intl'
import { APIError } from 'common/api/utils'
import { ENV_CONFIG } from 'common/envs/constants'
import type { InviteMode } from 'common/invitation'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { Input } from 'web/components/widgets/input'
import { api } from 'web/lib/api/api'
import { deliveryMessage, retryAtFrom } from './delivery-message'

// A Mod's or User's invite: an Invitation straight away, or a Nomination
// for the Admins to decide, as the caller's mode says. The server decides
// again, so a policy changed meanwhile is what counts.

export function InviteForm(props: {
  mode: Exclude<InviteMode, null>
  startingMana: number
  email: string
  onEmailChange: (email: string) => void
  onInvited: () => void
  onModeChange: () => Promise<void>
}) {
  const { mode, startingMana, email, onEmailChange, onInvited, onModeChange } =
    props
  const nominate = mode === 'nominate'
  const amount =
    ENV_CONFIG.moneyMoniker +
    numberFormat(undefined, { maximumSignificantDigits: 17 }).format(
      startingMana
    )
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMessage(undefined)
    try {
      const created = await api('create-invitation', {
        email: email.trim(),
        expectedMode: mode,
      })
      setMessage(
        created.kind === 'nomination'
          ? `Nominated ${created.nomination.email}. An Admin will decide.`
          : deliveryMessage(created.invitation)
      )
      onEmailChange('')
      onInvited()
    } catch (err) {
      const retryAt = retryAtFrom(err)
      const when = retryAt && new Date(retryAt).toLocaleString()
      setMessage(
        when
          ? `You can invite ${email.trim()} again at ${when}.`
          : err instanceof Error
          ? err.message
          : 'Could not invite'
      )
      if (
        err instanceof APIError &&
        (err.details as { invitationModeChanged?: boolean } | undefined)
          ?.invitationModeChanged
      ) {
        await onModeChange()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <Col className="bg-canvas-0 gap-3 rounded-lg p-4 shadow-sm">
        <p className="text-ink-600 text-sm">
          {nominate
            ? `Nominate someone by email. If an Admin approves, they get an invitation and receive the starting Mana set at approval. The current amount is ${amount}.`
            : `Invite someone by email. They get an invitation and start with ${amount} when they join.`}
        </p>
        <Row className="items-end gap-3">
          <label className="text-ink-700 flex min-w-0 grow flex-col gap-1 text-sm">
            Email
            <Input
              className="w-full min-w-0"
              type="email"
              required
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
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
