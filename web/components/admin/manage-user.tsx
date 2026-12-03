import { useState } from 'react'
import { toast } from 'react-hot-toast'

import type { UserRole } from 'common/user'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Row } from 'web/components/layout/row'
import { Input } from 'web/components/widgets/input'
import { api } from 'web/lib/api/api'

// An Admin's controls for one User: their role, Deactivation, and mana
// grants. The API refuses what would leave no active Admin.

export function ManageUser(props: {
  userId: string
  role: UserRole | null
  deactivatedTime: number | null
  onChange: () => void
}) {
  const { userId, role, deactivatedTime, onChange } = props
  const [busy, setBusy] = useState(false)

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await action()
      toast.success(done)
      onChange()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'That didn’t work.')
    } finally {
      setBusy(false)
    }
  }

  const setRole = (next: UserRole | null) =>
    run(
      () => api('admin-set-user-role', { userId, role: next }),
      next ? `Now ${next === 'admin' ? 'an Admin' : 'a Mod'}.` : 'Role removed.'
    )

  const deactivate = () => {
    if (
      confirm(
        'Deactivate this User? They are signed out and can’t sign in until reactivated. Their Markets, trades and comments stay.'
      )
    )
      run(() => api('admin-deactivate-user', { userId }), 'Deactivated.')
  }

  return (
    <Col className="border-ink-200 mb-4 gap-4 rounded border p-4">
      <h3 className="font-semibold">Manage</h3>

      <Row className="flex-wrap items-center gap-2">
        <span className="text-ink-600 w-28 text-sm">Role</span>
        {(['admin', 'mod', null] as const).map((option) => (
          <Button
            key={option ?? 'none'}
            size="xs"
            color={role === option ? 'indigo' : 'gray-outline'}
            disabled={busy || role === option || !!deactivatedTime}
            onClick={() => setRole(option)}
          >
            {option === 'admin' ? 'Admin' : option === 'mod' ? 'Mod' : 'None'}
          </Button>
        ))}
      </Row>

      <Row className="flex-wrap items-center gap-2">
        <span className="text-ink-600 w-28 text-sm">Account</span>
        {deactivatedTime ? (
          <>
            <span className="text-sm text-red-600">
              Deactivated {new Date(deactivatedTime).toLocaleString()}
            </span>
            <Button
              size="xs"
              color="gray-outline"
              disabled={busy}
              onClick={() =>
                run(
                  () => api('admin-reactivate-user', { userId }),
                  'Reactivated.'
                )
              }
            >
              Reactivate
            </Button>
          </>
        ) : (
          <>
            <span className="text-sm text-green-600">Active</span>
            <Button
              size="xs"
              color="red-outline"
              disabled={busy}
              onClick={deactivate}
            >
              Deactivate
            </Button>
          </>
        )}
      </Row>

      <GrantMana userId={userId} disabled={busy || !!deactivatedTime} />
    </Col>
  )
}

function GrantMana(props: { userId: string; disabled: boolean }) {
  const { userId, disabled } = props
  const [amount, setAmount] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const grant = async () => {
    const value = Number(amount)
    if (!(value > 0)) {
      toast.error('Enter an amount of mana.')
      return
    }
    setBusy(true)
    try {
      await api('admin-grant-mana', {
        userId,
        amount: value,
        message: message.trim() || undefined,
      })
      toast.success(`Granted M${value}.`)
      setAmount('')
      setMessage('')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'The grant failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Row className="flex-wrap items-center gap-2">
      <span className="text-ink-600 w-28 text-sm">Grant mana</span>
      <Input
        type="number"
        min={1}
        className="w-28"
        placeholder="Amount"
        value={amount}
        onChange={(e) => setAmount(e.target.value)}
      />
      <Input
        className="w-64"
        placeholder="Message (optional)"
        maxLength={200}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
      />
      <Button
        size="xs"
        color="indigo"
        loading={busy}
        disabled={disabled || busy}
        onClick={grant}
      >
        Grant
      </Button>
    </Row>
  )
}
