import clsx from 'clsx'
import { type ReactNode, useEffect, useState } from 'react'

// The phone header and the market's own header, which stick above the page:
// bet buttons under them are out of reach too.
const STUCK_HEADERS_PX = 112

type BetBarOption = {
  /** What the button says, and its name. */
  label: ReactNode
  name: string
  className?: string
  onClick: () => void
}

/**
 * Phones and tablets: once a market's chance and bet buttons have scrolled
 * up out of view, a bar above the bottom navigation keeps them in reach. It
 * shows the chance and a compact pair that opens the same bet dialog.
 * `watched` is the inline chance and buttons; `enabled` is whether betting is
 * possible now, with no dialog or resolve panel open. While a Member types
 * (a comment, say) it gives way.
 */
export function StickyBetBar(props: {
  watched: HTMLElement | null
  enabled: boolean
  chance: ReactNode
  options: BetBarOption[]
}) {
  const { watched, enabled, chance, options } = props
  const scrolledPast = useScrolledPast(watched)
  const typing = useTyping()
  const shown = enabled && scrolledPast && !typing

  // Room for the bar, so it covers nothing: see the market page's spacer and
  // its scroll-to-top button.
  useEffect(() => {
    if (!shown) return
    const root = document.documentElement
    root.style.setProperty('--bet-bar-height', '3.75rem')
    return () => {
      root.style.removeProperty('--bet-bar-height')
    }
  }, [shown])

  if (!shown) return null
  return (
    <section
      aria-label="Bet on this market"
      className="bg-canvas-0/95 border-ink-200 fixed inset-x-0 bottom-(--bottom-nav-height) z-30 flex h-15 items-center gap-3 border-t px-4 backdrop-blur-sm lg:hidden"
    >
      {chance && <div className="min-w-0 shrink text-sm leading-tight">{chance}</div>}
      {/* Without a chance beside them, the options share the row. */}
      <div className={clsx('flex min-w-0 gap-2', chance ? 'ml-auto' : 'flex-1')}>
        {options.map((option) => (
          <button
            key={option.name}
            type="button"
            aria-haspopup="dialog"
            aria-label={option.name}
            className={clsx(
              'motion-press flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl px-4 font-semibold',
              !chance && 'flex-1',
              option.className
            )}
            onClick={option.onClick}
          >
            {option.label}
          </button>
        ))}
      </div>
    </section>
  )
}

/** Whether `element` has scrolled up past the headers stuck at the top. */
function useScrolledPast(element: HTMLElement | null) {
  const [past, setPast] = useState(false)
  useEffect(() => {
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      ([entry]) => {
        const top = entry.rootBounds?.top ?? STUCK_HEADERS_PX
        setPast(!entry.isIntersecting && entry.boundingClientRect.bottom <= top)
      },
      { rootMargin: `-${STUCK_HEADERS_PX}px 0px 0px 0px` }
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
      setPast(false)
    }
  }, [element])
  return past
}

const NOT_TYPED = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file'])

const isTypingIn = (element: Element | null) =>
  (element instanceof HTMLInputElement && !NOT_TYPED.has(element.type)) ||
  element instanceof HTMLTextAreaElement ||
  element instanceof HTMLSelectElement ||
  (element instanceof HTMLElement && element.isContentEditable)

/** Whether focus is in a field a Member types in, with the keyboard up. */
function useTyping() {
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    const update = () => setTyping(isTypingIn(document.activeElement))
    // Focus leaving one field fires before it reaches the next.
    const left = () => setTimeout(update, 0)
    update()
    document.addEventListener('focusin', update)
    document.addEventListener('focusout', left)
    return () => {
      document.removeEventListener('focusin', update)
      document.removeEventListener('focusout', left)
    }
  }, [])
  return typing
}
