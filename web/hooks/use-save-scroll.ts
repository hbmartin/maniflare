import { useEffect } from 'react'

const scrollPositions = new Map<string, number>()

export const useSaveScroll = (locationKey: string) => {
  useEffect(() => {
    const scrollY = scrollPositions.get(locationKey)
    if (scrollY !== undefined) window.scrollTo(0, scrollY)

    const onScroll = () => {
      scrollPositions.set(locationKey, window.scrollY)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [locationKey])
}
