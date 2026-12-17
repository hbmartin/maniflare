import Link from 'next/link'

import { useNavigationShowsInvites } from 'web/hooks/use-show-invites'
import { useInstance } from 'web/lib/instance'

/** Below each page's main content: help, Settings, and Invite when the Member may. */
export const Footer = () => {
  const { name } = useInstance()
  const showInvites = useNavigationShowsInvites()
  const links = [
    ['How it works', '/how-it-works'],
    ['Settings', '/settings'],
    ...(showInvites ? [['Invite', '/me/invitations']] : []),
  ]
  return (
    <footer className="text-ink-600 col-span-full mb-4 mt-8 flex w-full flex-col items-center text-sm">
      <nav aria-label="Footer">
        {/* eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops list semantics from list-style: none lists */}
        <ul role="list" className="m-0 flex list-none flex-wrap justify-center gap-x-5 p-0">
          {links.map(([label, href]) => (
            <li key={href}>
              <Link
                href={href}
                prefetch={false}
                className="text-ink-700 hover:text-primary-700 flex min-h-11 items-center font-semibold"
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <p>{name}</p>
    </footer>
  )
}
