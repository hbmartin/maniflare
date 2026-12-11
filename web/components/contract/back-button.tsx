import { ArrowLeftIcon } from '@heroicons/react/solid'
import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import clsx from 'clsx'

import { isAuthPage } from 'common/auth/auth-pages'
import { Button, buttonClass, SizeType } from 'web/components/buttons/button'
import {
  browserNavigation,
  historyChangeEvent,
  recordedPreviousPath,
} from 'web/lib/back-history'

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
    const updateMode = () =>
      setMode(previousPageIsOurs(historyHere()) ? 'back' : 'home')
    const navigation = browserNavigation()
    const events = [historyChangeEvent, 'popstate', 'hashchange', 'pageshow']
    updateMode()
    events.forEach((event) => window.addEventListener(event, updateMode))
    navigation?.addEventListener('currententrychange', updateMode)
    return () => {
      events.forEach((event) => window.removeEventListener(event, updateMode))
      navigation?.removeEventListener('currententrychange', updateMode)
    }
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
  historyLength: number
  /** Null marks an entry with no known in-app predecessor. */
  recordedPath?: string | null
  referrer: string
  origin: string
}

/** Whether the tab has an in-app page behind this entry. */
export function previousPageIsOurs(here: HistoryHere): boolean {
  const { index, previousUrl, historyLength, recordedPath, referrer, origin } =
    here
  if (index !== undefined && index >= 0)
    return index > 0 && (!previousUrl || isOurPage(previousUrl, origin))
  if (historyLength <= 1) return false
  if (recordedPath !== undefined)
    return !!recordedPath && !isAuthPage(recordedPath)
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

function historyHere(): HistoryHere {
  const navigation = browserNavigation()
  const index = navigation?.currentEntry?.index
  const previous =
    index !== undefined && index > 0
      ? navigation?.entries?.()[index - 1]
      : undefined
  return {
    index,
    previousUrl: previous?.url ?? undefined,
    historyLength: window.history.length,
    recordedPath: recordedPreviousPath(),
    referrer: document.referrer,
    origin: window.location.origin,
  }
}
