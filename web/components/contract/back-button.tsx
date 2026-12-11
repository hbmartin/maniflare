import { ArrowLeftIcon } from '@heroicons/react/solid'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import clsx from 'clsx'

import { isAuthPage } from 'common/auth/auth-pages'
import { Button, buttonClass, SizeType } from 'web/components/buttons/button'

/**
 * Back to the page before this one, when that is a page of ours. When there
 * is none (the visitor opened a link from an email or a chat, or signed in on
 * the way here), a link to Home, rather than going back off-site, to
 * about:blank, or to the sign-in form.
 */
export function BackButton(props: { className?: string; size?: SizeType }) {
  const { className, size } = props
  const router = useRouter()
  const [mode, setMode] = useState<'back' | 'home' | 'hidden'>('hidden')

  // Can't put this in a useMemo to avoid the page jump else we'll get hydration errors.
  useEffect(() => {
    setMode(previousPageIsOurs(historyHere()) ? 'back' : 'home')
  }, [])

  if (mode === 'hidden') return null

  if (mode === 'home') {
    return (
      <Link
        // "/" sends members on to /home.
        href="/"
        className={clsx(
          buttonClass(size ?? 'md', 'gray-white'),
          'rounded',
          className
        )}
      >
        <ArrowLeftIcon className="h-5 w-5" aria-hidden />
        <div className="sr-only">Back to home</div>
      </Link>
    )
  }

  return (
    <Button
      className={clsx('rounded', className)}
      onClick={router.back}
      color={'gray-white'}
      size={size}
    >
      <ArrowLeftIcon className="h-5 w-5" aria-hidden />
      <div className="sr-only">Back</div>
    </Button>
  )
}

export type HistoryHere = {
  /** This page's place among the tab's entries on our origin, if known. */
  index?: number
  /** The URL of the entry before it, when the Navigation API gives it. */
  previousUrl?: string
  referrer: string
  origin: string
}

/**
 * Whether the tab's previous entry is one of our pages worth going back to:
 * not another site, and not a step of signing in. history.length can't tell:
 * a tab opened from a tweet has a length of 2 with an off-site entry behind
 * it. The Navigation API lists only same-origin entries, so an index above 0
 * means there is one of ours, and its URL says which. Where it is missing,
 * the referrer stands in (a full-page load from one of our pages). A page
 * reached from sign-in has it as its referrer even though sign-in replaced
 * its own history entry, so sign-in never counts.
 */
export function previousPageIsOurs(here: HistoryHere): boolean {
  const { index, previousUrl, referrer, origin } = here
  if (index !== undefined && index >= 0)
    return index > 0 && (!previousUrl || isOurPage(previousUrl, origin))
  return !!referrer && isOurPage(referrer, origin)
}

const isOurPage = (url: string, origin: string) => {
  try {
    const { origin: from, pathname } = new URL(url)
    return from === origin && !isAuthPage(pathname)
  } catch {
    return false
  }
}

type NavigationEntry = { index: number; url: string | null }
type Navigation = {
  currentEntry?: NavigationEntry | null
  entries?: () => NavigationEntry[]
}

function historyHere(): HistoryHere {
  const navigation = (window as unknown as { navigation?: Navigation })
    .navigation
  const index = navigation?.currentEntry?.index
  const previous =
    index !== undefined && index > 0
      ? navigation?.entries?.()[index - 1]
      : undefined
  return {
    index,
    previousUrl: previous?.url ?? undefined,
    referrer: document.referrer,
    origin: window.location.origin,
  }
}
