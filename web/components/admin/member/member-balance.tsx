import { useState, type FormEvent } from 'react'

import { formatMoney } from 'common/util/format'
import { Button } from 'web/components/buttons/button'
import { TextField } from 'web/components/widgets/text-field'
import { api } from 'web/lib/api/api'
import { MemberSection, type MemberInfo } from './member-details'

/** The Member's Balance, and a grant of mana from the bank. */
export function MemberBalance(props: { info: MemberInfo; onChange: () => Promise<void> }) {
  const { info, onChange } = props
  const { user, deactivatedTime } = info
  const [amount, setAmount] = useState('')
  const [message, setMessage] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string }>()

  const value = Number(amount)
  const amountError = value > 0 ? undefined : 'Enter an amount of mana above 0.'

  const grant = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitted(true)
    if (amountError || busy) return
    setBusy(true)
    setResult(undefined)
    try {
      await api('admin-grant-mana', {
        userId: user.id,
        amount: value,
        message: message.trim() || undefined,
      })
      setResult({ ok: true, text: `Granted ${formatMoney(value)} to ${user.username}.` })
      setAmount('')
      setMessage('')
      setSubmitted(false)
    } catch (e) {
      setResult({
        ok: false,
        text: e instanceof Error ? e.message : 'The grant didn’t go through.',
      })
      return
    } finally {
      setBusy(false)
    }
    // Outside the try: the grant went through whatever the read does, and
    // the page says so itself if it can't show the new Balance.
    await onChange()
  }

  return (
    <MemberSection title="Balance">
      <p className="text-3xl font-semibold tabular-nums">{formatMoney(user.balance)}</p>
      {deactivatedTime ? (
        <p className="text-ink-700">A deactivated member can’t be granted mana.</p>
      ) : (
        <form noValidate onSubmit={grant} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start gap-3">
            <TextField
              label="Grant mana"
              value={amount}
              onChange={setAmount}
              inputMode="numeric"
              placeholder="Amount"
              error={amountError}
              submitted={submitted}
              className="w-36"
            />
            <TextField
              label="Message (optional)"
              value={message}
              onChange={setMessage}
              maxLength={200}
              helper="Shown with the grant in their balance history."
              className="min-w-0 flex-1 basis-60"
            />
          </div>
          <div>
            <Button type="submit" loading={busy}>
              Grant
            </Button>
          </div>
        </form>
      )}
      {result && (
        <p
          role={result.ok ? 'status' : 'alert'}
          className={result.ok ? 'text-ink-700' : 'text-red-700 dark:text-red-400'}
        >
          {result.text}
        </p>
      )}
    </MemberSection>
  )
}
