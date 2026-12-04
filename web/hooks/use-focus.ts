import { useRef } from 'react'
import { useEvent } from 'client-common/hooks/use-event'

// Focus helper from https://stackoverflow.com/a/54159564/1222351
export function useFocus(): [React.RefObject<HTMLElement | null>, () => void] {
  const htmlElRef = useRef<HTMLElement>(null)
  const setFocus = useEvent(() => {
    htmlElRef.current?.focus()
  })

  return [htmlElRef, setFocus]
}
