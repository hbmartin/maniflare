import { useRef } from 'react'

import { useSafeLayoutEffect } from './use-safe-layout-effect'

/** Invalidates pending work as soon as a different request key commits. */
export function useRequestGeneration(key: string) {
  const generation = useRef(0)
  useSafeLayoutEffect(() => {
    return () => {
      generation.current++
    }
  }, [key])
  return generation
}
