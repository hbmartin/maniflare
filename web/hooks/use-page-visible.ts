import { useState, useEffect } from 'react'

export const useIsPageVisible = () => {
  const [isPageVisible, setIsPageVisible] = useState(
    typeof document !== 'undefined' ? !document.hidden : true
  )

  useEffect(() => {
    const updateVisibility = () => {
      setIsPageVisible(!document.hidden)
    }
    document.addEventListener('visibilitychange', updateVisibility)
    return () => {
      document.removeEventListener('visibilitychange', updateVisibility)
    }
  }, [])

  return isPageVisible
}

/**
 * How many times the page has come back into view since this mounted, such
 * as a phone waking or a tab being selected again. Mounting doesn't count.
 */
export const usePageShownCount = () => {
  const [count, setCount] = useState(0)

  useEffect(() => {
    const onVisibilityChange = () => {
      if (!document.hidden) setCount((shown) => shown + 1)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

  return count
}
