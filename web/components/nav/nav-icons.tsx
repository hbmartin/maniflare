import clsx from 'clsx'
import type { MouseEvent } from 'react'

import styles from './nav-icons.module.css'

export type NavIconName = keyof typeof artwork

export function NavIcon({ name, className }: { name: NavIconName; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      data-nav-icon={name}
      className={clsx(styles.icon, className)}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {artwork[name]}
    </svg>
  )
}

const artwork = {
  home: (
    <>
      <path d="M3 20h18" />
      <path d="M3 14.5 9 8.5l4.5 4.5L21 5.5M15 5.5h6v6" />
    </>
  ),
  portfolio: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M7.5 16v-3m4.5 3V8m4.5 8v-6" />
    </>
  ),
  'plus-circled': <path d="M5 12h14M12 5v14" strokeWidth="2.4" />,
  bell: (
    <path d="M9.5 20a2.8 2.8 0 0 0 5 0M12 2v1.5M18.5 10a6.5 6.5 0 0 0-13 0c0 3.4-1 4.5-2 5.8-.45.62.02 1.45.8 1.45h15.4c.78 0 1.25-.83.8-1.45-1-1.3-2-2.4-2-5.8Z" />
  ),
  'hamburger-menu': (
    <g stroke="none" fill="currentColor">
      <circle cx="4.5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19.5" cy="12" r="2" />
    </g>
  ),
  'cross-2': <path d="M5 5l14 14M19 5 5 19" />,
  enter: <path d="M11 3h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-8M3 12h12M10 7l5 5-5 5" />,
}

const animationCleanup = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()

export function playNavAnimation(event: MouseEvent<HTMLElement>) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const control = event.currentTarget
  const pending = animationCleanup.get(control)
  if (pending !== undefined) {
    clearTimeout(pending)
    control.removeAttribute('data-nav-playing')
    // Commit the rest style so the same animation can play again on this control.
    void control.offsetWidth
  }
  control.setAttribute('data-nav-playing', '')
  animationCleanup.set(
    control,
    setTimeout(() => {
      control.removeAttribute('data-nav-playing')
      animationCleanup.delete(control)
    }, 800)
  )
}
