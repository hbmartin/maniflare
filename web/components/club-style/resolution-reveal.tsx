import clsx from 'clsx'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { useEvent } from 'client-common/hooks/use-event'
import { playClubSound } from 'web/lib/club-sounds'
import { safeLocalStorage } from 'web/lib/util/local'

// The drumroll lasts this long before the outcome lands.
const DRUMROLL_MS = 1400

export type RevealResult =
  | { kind: 'won'; text: string }
  | { kind: 'lost'; text: string }
  | { kind: 'other'; text: string }

/**
 * A resolved market's outcome, revealed: the first time a Member who bet
 * opens it, a card shakes through a drumroll, then the outcome is stamped
 * on it with their result, confetti behind a win (ResultsCard plays it once
 * `onRevealed` fires) and a little rain over a loss. Tapping anywhere, or
 * Escape, closes it. With reduced motion, or seen before in this browser, it
 * doesn't show and `onRevealed` fires at once.
 */
export function ResolutionReveal(props: {
  marketId: string
  userId: string
  question: string
  outcome: { text: string; side?: 'YES' | 'NO' }
  result: RevealResult
  onRevealed: () => void
}) {
  const { marketId, userId, question, outcome, result, onRevealed } = props
  const [stage, setStage] = useState<'hidden' | 'drumroll' | 'revealed'>('hidden')
  const titleId = useId()
  const close = useRef<HTMLButtonElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // Read when the reveal lands, so a newer result or callback is the one used.
  const latest = useRef({ onRevealed, kind: result.kind })
  useEffect(() => {
    latest.current = { onRevealed, kind: result.kind }
  })
  const key = `revealed-${userId}-${marketId}`

  // Seen once the outcome lands or the Member closes it, never before: a
  // drumroll cut short (a reload, React's double run in development) plays
  // again next time.
  const finish = useEvent(() => {
    clearTimeout(timer.current)
    safeLocalStorage?.setItem(key, '1')
    latest.current.onRevealed()
  })
  const dismiss = useEvent(() => {
    finish()
    setStage('hidden')
  })

  useEffect(() => {
    if (
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      safeLocalStorage?.getItem(key)
    ) {
      latest.current.onRevealed()
      return
    }
    setStage('drumroll')
    playClubSound('drumroll')
    timer.current = setTimeout(() => {
      finish()
      setStage('revealed')
      playClubSound(latest.current.kind === 'lost' ? 'lose' : 'win')
    }, DRUMROLL_MS)
    return () => clearTimeout(timer.current)
  }, [key, finish])

  const open = stage !== 'hidden'
  useEffect(() => {
    if (!open) return
    close.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, dismiss])

  if (!open) return null
  // At the page's top, over its navigation too.
  return createPortal(
    // The whole backdrop closes it; the button is for keyboards and readers.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- Escape and the button close it too
    <div
      className="bg-ink-1000/55 fixed inset-0 z-[70] grid place-items-center p-6 backdrop-blur-[2px]"
      onClick={dismiss}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={clsx(
          'sticker relative flex w-full max-w-sm flex-col items-center gap-4 px-6 py-7 text-center',
          stage === 'drumroll' && 'club-drumroll'
        )}
      >
        <p id={titleId} className="text-ink-700 line-clamp-2 text-sm font-semibold">
          {question}
        </p>
        {stage === 'drumroll' ? (
          <>
            <span aria-hidden className="text-6xl">
              ✉️
            </span>
            <p className="font-display text-2xl font-extrabold tracking-tight">
              And the answer is…
            </p>
          </>
        ) : (
          <>
            <span
              className="club-stamp club-slam text-5xl"
              data-side={outcome.side}
              style={outcome.side ? undefined : { color: 'rgb(var(--color-primary-700))' }}
            >
              {outcome.text}
            </span>
            {result.kind === 'lost' && <RainCloud />}
            <p
              className={clsx(
                'club-rise font-display text-xl font-extrabold tracking-tight',
                result.kind === 'won' ? 'text-teal-700' : 'text-ink-1000'
              )}
            >
              {result.text}
            </p>
          </>
        )}
        <button
          ref={close}
          type="button"
          className={clsx(
            'font-display min-h-11 rounded-full px-6 text-sm font-extrabold',
            stage === 'drumroll'
              ? 'text-ink-700'
              : 'bg-primary-700 dark:bg-primary-500 border-ink-1000 dark:border-ink-300 sticker-press border-2 text-white'
          )}
          onClick={dismiss}
        >
          {stage === 'drumroll' ? 'Skip' : result.kind === 'won' ? 'Nice' : 'Close'}
        </button>
      </div>
    </div>,
    document.body
  )
}

/** A small cloud with rain falling from it, for a loss. */
function RainCloud() {
  return (
    <span aria-hidden className="club-rise relative block h-14 w-20">
      <svg viewBox="0 0 80 40" className="absolute inset-x-0 top-0 h-9 w-20">
        <path
          d="M18 36 C6 36 4 22 15 20 C15 10 28 6 34 14 C38 4 56 4 58 16 C70 14 76 26 66 34 C64 36 62 36 60 36 Z"
          className="fill-ink-300 stroke-ink-1000 dark:stroke-ink-300"
          strokeWidth="2"
        />
      </svg>
      <span className="club-rain absolute inset-x-0 top-8 flex justify-center gap-4">
        <i className="bg-primary-500 block h-3 w-1 rounded-full" />
        <i className="bg-primary-500 block h-3 w-1 rounded-full" />
        <i className="bg-primary-500 block h-3 w-1 rounded-full" />
      </span>
    </span>
  )
}
