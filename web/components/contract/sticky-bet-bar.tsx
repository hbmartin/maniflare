import clsx from 'clsx'
import { type ReactNode, useEffect, useState } from 'react'

import { preloadBetDialogProps } from 'web/components/bet/lazy-bet-dialog'

type BetBarOption = {
  /** Stays the same while the label changes, so the button isn't replaced. */
  id: string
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
 * possible now, with no resolve panel open. While a Member types (a comment,
 * say) or a dialog is open it gives way, hidden rather than removed: the bet
 * dialog it opens hands focus back to its button when it closes.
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
  const shown = enabled && scrolledPast

  // Room for the bar, so it covers nothing: see the market page's spacer and
  // its scroll-to-top button.
  useEffect(() => {
    if (!shown || typing) return
    const root = document.documentElement
    root.style.setProperty('--bet-bar-height', '3.75rem')
    return () => {
      root.style.removeProperty('--bet-bar-height')
    }
  }, [shown, typing])

  if (!shown) return null
  return (
    <section
      aria-label="Bet on this market"
      className={clsx(
        'bg-canvas-0/95 border-ink-200 fixed inset-x-0 bottom-(--bottom-nav-height) z-30 flex h-15 items-center gap-3 border-t px-4 backdrop-blur-sm lg:hidden',
        // A modal covers the page. Nonmodal help and member cards leave the bar in place.
        '[:root:has([aria-modal=true],dialog:modal)_&]:hidden',
        typing && 'hidden'
      )}
    >
      {chance && <div className="min-w-0 shrink text-sm leading-tight">{chance}</div>}
      {/* Without a chance beside them, the options share the row. */}
      <div className={clsx('flex min-w-0 gap-2', chance ? 'ml-auto' : 'flex-1')}>
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-haspopup="dialog"
            aria-label={option.name}
            className={clsx(
              'motion-press flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl px-4 font-semibold',
              !chance && 'flex-1',
              option.className
            )}
            onClick={option.onClick}
            {...preloadBetDialogProps}
          >
            {option.label}
          </button>
        ))}
      </div>
    </section>
  )
}

/**
 * Where the headers stuck at the top end: the market's toolbar, which sticks
 * under the phone header. Measured, since the phone header grows by the safe
 * area at the top of a home-screen app.
 */
function stuckHeadersBottom() {
  const toolbar = document.querySelector<HTMLElement>('[data-market-toolbar]')
  if (!toolbar || !toolbar.offsetHeight) return 0
  return Math.round((parseFloat(getComputedStyle(toolbar).top) || 0) + toolbar.offsetHeight)
}

/** Whether `element` has scrolled up past the headers stuck at the top. */
function useScrolledPast(element: HTMLElement | null) {
  const [past, setPast] = useState(false)
  const [headers, setHeaders] = useState<number>()
  // The safe area changes as the phone turns.
  useEffect(() => {
    const measure = () => setHeaders(stuckHeadersBottom())
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  useEffect(() => {
    if (!element || headers === undefined || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      ([entry]) => {
        const top = entry.rootBounds?.top ?? headers
        setPast(!entry.isIntersecting && entry.boundingClientRect.bottom <= top)
      },
      { rootMargin: `-${headers}px 0px 0px 0px` }
    )
    observer.observe(element)
    return () => {
      observer.disconnect()
      setPast(false)
    }
  }, [element, headers])
  return past
}

const NOT_TYPED = new Set(['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file'])

// A field in a dialog doesn't count: the bar gives way to the dialog itself,
// and the field goes with it, maybe without a focusout, just as the dialog
// hands focus back to the bar's button.
const isTypingIn = (element: Element | null) =>
  ((element instanceof HTMLInputElement && !NOT_TYPED.has(element.type)) ||
    element instanceof HTMLTextAreaElement ||
    element instanceof HTMLSelectElement ||
    (element instanceof HTMLElement && element.isContentEditable)) &&
  !element.closest('[role=dialog]')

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
