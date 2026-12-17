import { FormEvent, useRef, useState } from 'react'

import { formatDeadline } from 'common/util/dates'
import { APIError } from 'common/api/utils'
import type { InviteMode } from 'common/invitation'
import { formatMoney } from 'common/util/format'
import { emailError, TextField } from 'web/components/widgets/text-field'
import { api } from 'web/lib/api/api'
import { useMemberTimezone } from 'web/lib/member-timezone'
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
  const { mode, startingMana, email, onEmailChange, onInvited, onModeChange } = props
  const nominate = mode === 'nominate'
  const amount = formatMoney(startingMana)
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [failure, setFailure] = useState<string>()
  const [success, setSuccess] = useState<string>()
  const field = useRef<HTMLInputElement>(null)
  const timeZone = useMemberTimezone()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitted(true)
    setSuccess(undefined)
    if (emailError(email)) {
      field.current?.focus()
      return
    }
    setBusy(true)
    setFailure(undefined)
    try {
      const created = await api('create-invitation', {
        email: email.trim(),
        expectedMode: mode,
      })
      setSuccess(
        created.kind === 'nomination'
          ? `Nominated ${created.nomination.email}. An Admin will decide.`
          : deliveryMessage(created.invitation)
      )
      setSubmitted(false)
      onEmailChange('')
      onInvited()
    } catch (err) {
      const retryAt = retryAtFrom(err)
      setFailure(
        retryAt
          ? `You can invite ${email.trim()} again ${formatDeadline(retryAt, Date.now(), timeZone)}.`
          : err instanceof Error
            ? err.message
            : 'Could not invite'
      )
      if (
        err instanceof APIError &&
        (err.details as { invitationModeChanged?: boolean } | undefined)?.invitationModeChanged
      ) {
        await onModeChange()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="bg-canvas-0 border-ink-200 rounded-2xl border p-4"
    >
      <TextField
        inputRef={field}
        type="email"
        label="Email"
        autoComplete="email"
        inputMode="email"
        value={email}
        onChange={(value) => {
          onEmailChange(value)
          setFailure(undefined)
          setSuccess(undefined)
        }}
        error={failure ?? emailError(email)}
        submitted={submitted}
        success={!!success}
        helper={
          success ??
          (nominate
            ? `Nominate someone by email. If an Admin approves, they get an invitation and receive the starting mana set at approval. The current amount is ${amount}.`
            : `Invite someone by email. They get an invitation and start with ${amount} when they join.`)
        }
        action={{ label: nominate ? 'Nominate' : 'Invite', type: 'submit', loading: busy }}
      />
    </form>
  )
}
