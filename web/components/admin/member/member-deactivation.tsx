import { useState } from 'react'

import { DangerAction, DangerZone } from 'web/components/admin/danger-zone'
import { DateTime } from 'web/components/widgets/date-time'
import { useUser } from 'web/hooks/use-user'
import { api } from 'web/lib/api/api'
import type { MemberInfo } from './member-details'

/** Deactivation, and reactivation, at the bottom of the Member page. */
export function MemberDeactivation(props: { info: MemberInfo; onChange: () => Promise<void> }) {
  const { info, onChange } = props
  const { user, deactivatedTime } = info
  const self = useUser()?.id === user.id
  const [status, setStatus] = useState<string>()

  const run = async (action: () => Promise<unknown>, done: string) => {
    setStatus(undefined)
    try {
      await action()
      setStatus(done)
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'That didn’t go through.')
      return
    }
    // It went through; the page reports a failed read of the Member on its own.
    await onChange()
  }

  return (
    <DangerZone>
      {deactivatedTime ? (
        <DangerAction
          title="Deactivation"
          description={
            <>
              Deactivated <DateTime time={deactivatedTime} focusable />. They can’t sign in or act,
              and their markets, bets and comments stay.
            </>
          }
          action="Reactivate"
          color="gray-outline"
          confirm={{
            title: `Reactivate ${user.username}?`,
            body: 'They can sign in again with their email, and act as before.',
          }}
          onConfirm={() =>
            run(() => api('admin-reactivate-user', { userId: user.id }), 'Reactivated.')
          }
          status={status}
        />
      ) : (
        <DangerAction
          title="Deactivation"
          description={
            self
              ? 'You can’t deactivate yourself here: use your own Settings.'
              : 'Signs them out everywhere and keeps them out until reactivated. Their markets, bets and comments stay.'
          }
          action="Deactivate"
          disabled={self}
          confirm={{
            title: `Deactivate ${user.username}?`,
            body: 'They’re signed out on every device and can’t sign in until an Admin reactivates them. Their markets, bets and comments stay.',
          }}
          onConfirm={() =>
            run(() => api('admin-deactivate-user', { userId: user.id }), 'Deactivated.')
          }
          status={status}
        />
      )}
    </DangerZone>
  )
}
