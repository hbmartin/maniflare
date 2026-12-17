import { KeyIcon, ShieldCheckIcon } from '@heroicons/react/24/outline'
import clsx from 'clsx'

// Mod actions (things you can only do because you're a mod or admin) carry a
// shield, and Admin actions a key, matching the badges by their names. This
// lets mods tell at a glance which controls they'd be using as a mod rather
// than as a Member. They stay in the text's own colour: the mark, not a hue,
// sets them apart.
export const MOD_ACTION_TEXT_CLASS = 'text-ink-800'

export function ModActionBadge(props: { admin?: boolean; className?: string }) {
  const { admin, className } = props
  return (
    <span
      title={admin ? 'Admin action' : 'Mod action'}
      className={clsx('inline-flex shrink-0', className)}
    >
      <ModActionIcon admin={admin} className="h-4 w-4" />
      <span className="sr-only">{admin ? '(Admin action)' : '(Mod action)'}</span>
    </span>
  )
}

// Small "Mod" / "Admin" label for panels where you're acting on someone else's content
export function ModActionTag(props: { admin?: boolean; className?: string }) {
  const { admin, className } = props
  return (
    <span
      className={clsx(
        'border-ink-300 text-ink-700 inline-flex items-center gap-0.5 rounded-full border px-1.5 py-px align-baseline text-xs font-medium',
        className
      )}
    >
      <ModActionIcon admin={admin} className="h-3.5 w-3.5" />
      {admin ? 'Admin' : 'Mod'}
    </span>
  )
}

function ModActionIcon(props: { admin?: boolean; className: string }) {
  const { admin, className } = props
  return admin ? (
    <KeyIcon className={className} aria-hidden />
  ) : (
    <ShieldCheckIcon className={className} aria-hidden />
  )
}
