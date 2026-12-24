import clsx from 'clsx'
import Link from 'next/link'

import { buttonClass } from 'web/components/buttons/button'
import { useNavigationShowsInvites } from 'web/hooks/use-show-invites'

/**
 * At the top of the Club page, for a Member the navigation gives Invite to:
 * a nudge to bring someone in, and the way to the Invitations page.
 */
export function InviteBanner() {
  const showInvites = useNavigationShowsInvites()
  if (!showInvites) return null
  return (
    <aside aria-label="Invite" className="sticker-sm punch-card flex items-center gap-3 px-4 py-3">
      <span aria-hidden className="text-2xl leading-none">
        💌
      </span>
      <p className="text-ink-700 min-w-0 flex-1 text-sm">
        <span className="font-display text-ink-1000 block text-base font-extrabold leading-snug">
          Who’s missing?
        </span>
        Bring in someone you’d like to bet against.
      </p>
      <Link
        href="/me/invitations"
        prefetch={false}
        className={clsx(buttonClass('sm', 'indigo'), 'shrink-0')}
      >
        Invite
      </Link>
    </aside>
  )
}
