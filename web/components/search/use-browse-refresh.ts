import { useEffect, useRef } from 'react'

import { useApiSubscription } from 'client-common/hooks/use-api-subscription'
import { useEvent } from 'client-common/hooks/use-event'
import { MINUTE_MS } from 'common/util/time'

const NEW_MARKET_TOPICS = ['global/new-contract']
const NEW_MARKET_REFRESH_DELAY_MS = 250

export function useBrowseRefresh(
  enabled: boolean,
  visible: boolean,
  refresh: () => void,
  alreadyLoaded = false
) {
  const hasRun = useRef(false)
  const returning = useRef(false)
  const hasInitialResults = useEvent(() => alreadyLoaded)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const refreshVisible = useEvent(() => {
    if (enabled && visible && !document.hidden) refresh()
  })
  const onNewMarket = () => {
    if (!enabled || !visible || document.hidden || timer.current !== undefined) return
    timer.current = setTimeout(() => {
      timer.current = undefined
      refreshVisible()
    }, NEW_MARKET_REFRESH_DELAY_MS)
  }
  useApiSubscription({
    enabled,
    topics: NEW_MARKET_TOPICS,
    onBroadcast: onNewMarket,
  })

  useEffect(() => {
    if (!enabled || !visible) {
      // Results first shown after the page was hidden may be long out of date.
      // Held until the refresh can run, through a render that is shown but not yet ready.
      returning.current ||= hasRun.current || !visible
      return
    }
    if (returning.current || !hasInitialResults()) refreshVisible()
    hasRun.current = true
    returning.current = false
    const poll = setInterval(refreshVisible, MINUTE_MS)
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) refreshVisible()
    }
    window.addEventListener('pageshow', onPageShow)
    return () => {
      clearInterval(poll)
      clearTimeout(timer.current)
      timer.current = undefined
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [enabled, visible, refreshVisible, hasInitialResults])
}
