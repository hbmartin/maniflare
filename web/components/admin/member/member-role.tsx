import { useState } from 'react'

import type { UserRole } from 'common/user'
import { ConfirmDialog } from 'web/components/admin/danger-zone'
import { ChoicesToggleGroup } from 'web/components/widgets/choices-toggle-group'
import { api } from 'web/lib/api/api'
import { MemberSection, type MemberInfo } from './member-details'

type Choice = UserRole | 'none'

const ROLE_CHOICES: Record<string, Choice> = { Admin: 'admin', Mod: 'mod', None: 'none' }

const ROLE_NOTES: Record<Choice, string> = {
  admin: 'Admins manage Invitations, roles, Deactivation and mana grants.',
  mod: 'Mods hide comments, apply bans, and edit or resolve other members’ markets.',
  none: 'No role: a member like any other.',
}

/**
 * The Member's role, changed in place. Giving or taking away Admin asks
 * first; the API refuses to leave the club without an active Admin.
 */
export function MemberRole(props: { info: MemberInfo; onChange: () => Promise<void> }) {
  const { info, onChange } = props
  const { user, role, deactivatedTime } = info
  const current: Choice = role ?? 'none'
  const [pending, setPending] = useState<Choice>()
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string }>()

  const apply = async (next: Choice) => {
    setBusy(true)
    setResult(undefined)
    try {
      await api('admin-set-user-role', {
        userId: user.id,
        role: next === 'none' ? null : next,
      })
      setResult({
        ok: true,
        text:
          next === 'none'
            ? `${user.username} has no role now.`
            : `${user.username} is now ${next === 'admin' ? 'an Admin' : 'a Mod'}.`,
      })
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : 'The role didn’t change.' })
      return
    } finally {
      setBusy(false)
      setPending(undefined)
    }
    // The role changed; the page reports a failed read of it on its own.
    await onChange()
  }

  const choose = (next: Choice) => {
    if (next === current || busy) return
    if (next === 'admin' || current === 'admin') setPending(next)
    else void apply(next)
  }

  return (
    <MemberSection title="Role">
      <ChoicesToggleGroup
        currentChoice={current}
        choicesMap={ROLE_CHOICES}
        setChoice={(choice) => choose(choice as Choice)}
        disabled={busy || !!deactivatedTime}
        ariaLabel="Role"
        className="self-start"
      />
      <p className="text-ink-700">
        {deactivatedTime ? 'Reactivate this member to change their role.' : ROLE_NOTES[current]}
      </p>
      {result && (
        <p
          role={result.ok ? 'status' : 'alert'}
          className={result.ok ? 'text-ink-700' : 'text-red-700 dark:text-red-400'}
        >
          {result.text}
        </p>
      )}
      <ConfirmDialog
        open={!!pending}
        setOpen={(open) => !open && !busy && setPending(undefined)}
        title={
          pending === 'admin'
            ? `Make ${user.username} an Admin?`
            : `Take Admin away from ${user.username}?`
        }
        action={pending === 'admin' ? 'Make Admin' : 'Remove Admin'}
        color={pending === 'admin' ? 'indigo' : 'red'}
        busy={busy}
        onConfirm={() => pending && apply(pending)}
      >
        {pending === 'admin'
          ? 'They’ll manage Invitations, roles, Deactivation and mana grants, as you do.'
          : `They’ll lose the Admin pages${pending === 'mod' ? ' and become a Mod' : ''}.`}
      </ConfirmDialog>
    </MemberSection>
  )
}
