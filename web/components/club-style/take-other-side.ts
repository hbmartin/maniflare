import { createContext } from 'react'

/**
 * Take the other side, from the page that owns the market's betting: it
 * opens that page's bet dialog the opposite way. The trades list reads it,
 * so it never imports the bet dialog itself (which reaches back to it).
 * Where no page provides it, the trades list leaves the button out.
 */
type TakeOtherSide = {
  open: (outcome: 'YES' | 'NO') => void
  /** Starts loading the bet dialog as the Member reaches for the button. */
  preloadProps: {
    onPointerEnter: () => void
    onFocus: () => void
    onTouchStart: () => void
  }
}

export const TakeOtherSideContext = createContext<TakeOtherSide | undefined>(undefined)
