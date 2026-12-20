import { useEffect, useState } from 'react'

import type { NeedsYou } from 'common/home'
import { usePageShownCount } from 'web/hooks/use-page-visible'
import { api } from 'web/lib/api/api'

/**
 * Needs you: with the page, unless the server couldn't read it, then read
 * again each time the page is shown, as markets close and get resolved.
 */
export function useNeedsYou(rendered?: NeedsYou, refreshKey?: number) {
  const shown = usePageShownCount()
  const [fetched, setFetched] = useState<NeedsYou>()
  const hasRendered = rendered !== undefined
  useEffect(() => {
    if (hasRendered && shown === 0) return
    let current = true
    api('home-needs-you', {}).then(
      (data) => {
        if (current) setFetched(data)
      },
      (error) => console.error('Could not load what needs you', error)
    )
    return () => {
      current = false
    }
  }, [hasRendered, shown, refreshKey])
  return fetched ?? rendered
}
