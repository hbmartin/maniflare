import { FormEvent, useEffect, useState } from 'react'

import {
  INVITATION_POLICIES,
  type InvitationPolicy,
  type InvitationSettings,
} from 'common/invitation'
import { clearAPIGetterCache } from 'client-common/hooks/use-api-getter'
import { Button } from 'web/components/buttons/button'
import { Col } from 'web/components/layout/col'
import { Input } from 'web/components/widgets/input'
import { api } from 'web/lib/api/api'

const POLICY_LABELS: Record<InvitationPolicy, string> = {
  admins: 'Admins only',
  users: 'Any User',
  approval: 'Any User, with an Admin’s approval',
}

// The Admins' Invitation policy and the starting Mana of the Invitations
// they don't make themselves. Mods invite under every policy.

export function InvitationSettingsForm(props: {
  settings: InvitationSettings | undefined
  onSaved: () => void
}) {
  const { settings, onSaved } = props
  const [policy, setPolicy] = useState<InvitationPolicy>('admins')
  const [startingMana, setStartingMana] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string>()

  useEffect(() => {
    if (!settings) return
    setPolicy(settings.policy)
    setStartingMana(String(settings.startingMana))
  }, [settings?.policy, settings?.startingMana])

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setMessage(undefined)
    try {
      await api('admin-update-invitation-settings', {
        policy,
        startingMana: Number(startingMana),
      })
      clearAPIGetterCache('get-invitation-settings')
      setMessage('Saved.')
      onSaved()
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Could not save')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save}>
      <Col className="@container bg-canvas-0 gap-3 rounded-lg p-4 shadow-sm">
        <div className="@xl:grid-cols-[minmax(0,1fr)_10rem_auto] grid grid-cols-1 items-end gap-3">
          <label className="text-ink-700 flex min-w-0 flex-col gap-1 text-sm">
            Who can invite
            <select
              className="border-ink-300 bg-canvas-0 h-12 w-full min-w-0 rounded-md border pl-3 pr-8"
              value={policy}
              onChange={(e) => setPolicy(e.target.value as InvitationPolicy)}
            >
              {INVITATION_POLICIES.map((p) => (
                <option key={p} value={p}>
                  {POLICY_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
          <label className="text-ink-700 flex min-w-0 flex-col gap-1 text-sm">
            Their starting mana
            <Input
              className="w-full min-w-0"
              type="number"
              min={0}
              required
              value={startingMana}
              onChange={(e) => setStartingMana(e.target.value)}
            />
          </label>
          <Button
            type="submit"
            size="xl"
            className="h-12"
            loading={busy}
            disabled={!settings}
          >
            Save
          </Button>
        </div>
        <p className="text-ink-500 text-xs">
          Mods can always invite. Invitations from Mods and Users, and approved
          nominations, start their User with this amount and no role.
        </p>
        {message && (
          <p role="status" className="text-ink-600 text-sm">
            {message}
          </p>
        )}
      </Col>
    </form>
  )
}
