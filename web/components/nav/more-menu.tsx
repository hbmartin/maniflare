import { CloseButton, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react'
import clsx from 'clsx'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useEffect } from 'react'

import type { User } from 'common/user'
import { ExplainerPanel } from 'web/components/explainer-panel'
import { MOD_ACTION_TEXT_CLASS, ModActionBadge } from 'web/components/moderation/mod-action'
import { ThemeSelect } from 'web/components/widgets/theme-select'
import { useAPIGetter } from 'web/hooks/use-api-getter'
import { NavIcon } from './nav-icons'
import { ProfileSummary } from './profile-summary'

const community = [
  ['Activity', '/activity'],
  ['Explore', '/explore'],
  ['Topics', '/browse?t=Topics'],
  ['Members', '/browse?t=Users'],
  ['Leagues', '/leagues'],
  ['Leaderboards', '/leaderboards'],
  ['Club calibration', '/calibration'],
] as const

const tools = [
  ['Your feed', '/feed'],
  ['Live activity', '/live'],
  ['My calibration', '/my-calibration'],
  ['Calculator', '/calculator'],
  ['Mana transfers', '/payments'],
  ['Mana links', '/links'],
] as const

export function MoreMenu(props: { user: User; showInvites: boolean; onClose: () => void }) {
  const { user, showInvites, onClose } = props
  const router = useRouter()
  const { data: puzzle } = useAPIGetter('get-predictle-markets', {})
  useEffect(() => {
    // This menu lives above the page, including when Back changes the route.
    router.events.on('routeChangeStart', onClose)
    return () => router.events.off('routeChangeStart', onClose)
  }, [router.events, onClose])

  return (
    <Dialog open onClose={onClose} className="fixed inset-0 z-[60]">
      <DialogBackdrop className="fixed inset-0 bg-slate-950/40" />
      <div className="fixed inset-0 flex items-end justify-center sm:items-center">
        <DialogPanel className="bg-canvas-0 text-ink-900 max-h-[90dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-xl sm:rounded-3xl">
          <div className="bg-canvas-0 sticky top-0 z-10 flex items-center justify-between py-3">
            <DialogTitle className="text-2xl font-bold tracking-tight">
              More<span className="sr-only"> menu</span>
            </DialogTitle>
            <CloseButton
              data-autofocus
              aria-label="Close menu"
              className="text-ink-700 hover:bg-ink-100 -mr-2 flex h-11 w-11 items-center justify-center rounded-xl"
            >
              <NavIcon name="cross-2" className="h-5 w-5" />
            </CloseButton>
          </div>

          <ProfileSummary user={user} showUsername className="bg-canvas-50" />
          <div className="my-2 grid grid-cols-2 gap-x-1">
            <MenuLink name="Balance & net worth" href="/me?tab=summary" />
            <MenuLink name="Account" href="/me/account" />
            {showInvites && <MenuLink name="Invites" href="/me/invitations" />}
            {user.role === 'admin' && <MenuLink name="Admin" href="/admin" admin />}
          </div>
          <section className="border-ink-200 border-y py-3">
            <h2 className="text-ink-600 px-2 pb-1 text-sm font-bold">Community</h2>
            <div className="grid grid-cols-2 gap-x-1">
              {community.map(([name, href]) => (
                <MenuLink key={href} name={name} href={href} />
              ))}
              {!!puzzle?.markets.length && <MenuLink name="Predictle" href="/predictle" />}
            </div>
          </section>
          <details className="border-ink-200 mb-4 border-b py-1">
            <summary className="text-ink-700 hover:text-primary-700 cursor-pointer px-2 py-3 font-semibold">
              Tools and feeds
            </summary>
            <div className="grid grid-cols-2 gap-x-1 pb-2">
              {tools.map(([name, href]) => (
                <MenuLink key={href} name={name} href={href} />
              ))}
            </div>
          </details>
          <details className="border-ink-200 mb-4 border-b pb-2">
            <summary className="text-ink-700 hover:text-primary-700 cursor-pointer px-2 pb-2 font-semibold">
              How markets work
            </summary>
            <ExplainerPanel />
          </details>
          <div className="px-2">
            <ThemeSelect />
          </div>
        </DialogPanel>
      </div>
    </Dialog>
  )
}

function MenuLink(props: { name: string; href: string; admin?: boolean }) {
  const { name, href, admin } = props
  return (
    <Link
      href={href}
      prefetch={false}
      className={clsx(
        'hover:bg-primary-50 flex min-h-11 items-center gap-1.5 rounded-lg px-2 py-2 font-semibold leading-tight',
        admin ? MOD_ACTION_TEXT_CLASS : 'text-ink-900 hover:text-primary-700'
      )}
    >
      {admin && <ModActionBadge admin />}
      {name}
    </Link>
  )
}
