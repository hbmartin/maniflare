import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'

import { useEvent } from 'client-common/hooks/use-event'
import { Modal } from 'web/components/layout/modal'
import { playClubSound } from 'web/lib/club-sounds'
import { safeLocalStorage } from 'web/lib/util/local'

// The drumroll lasts this long before the outcome lands.
const DRUMROLL_MS = 1400

// Stops a sound playClubSound started, if one is playing.
const silence = (sound: { current: (() => void) | undefined }) => {
  sound.current?.()
  sound.current = undefined
}

export type RevealResult =
  | { kind: 'won'; text: string }
  | { kind: 'lost'; text: string }
  | { kind: 'other'; text: string }

/**
 * A resolved market's outcome, revealed: the first time a Member who bet
 * opens it, a card shakes through a drumroll, then the outcome is stamped
 * on it with their result, confetti behind a win (ResultsCard plays it once
 * `onRevealed` fires) and a little rain over a loss. It's a modal dialog:
 * the page waits behind it, and Escape, the button or a tap outside closes
 * it. The outcome is announced as it lands.
 *
 * It waits until the page is seen, as WinCelebration does: a market opened
 * in a background tab keeps its reveal, and a drumroll the tab hides from
 * starts again when it's shown. With reduced motion, or seen before in this
 * browser, it doesn't show and `onRevealed` fires at once.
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
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // What stops the drumroll's sound: hidden, closed or gone, it stops too.
  const drum = useRef<() => void>(undefined)
  // Set once the outcome lands or the Member closes it.
  const done = useRef(false)
  // Read when the reveal lands, so a newer result or callback is the one used.
  const latest = useRef({ onRevealed, kind: result.kind })
  useEffect(() => {
    latest.current = { onRevealed, kind: result.kind }
  })
  const key = `revealed-${userId}-${marketId}`

  // Seen once the outcome lands or the Member closes it, never before: a
  // drumroll cut short (a reload, a hidden tab, React's double run in
  // development) plays again.
  const finish = useEvent(() => {
    if (done.current) return
    done.current = true
    clearTimeout(timer.current)
    safeLocalStorage?.setItem(key, '1')
    latest.current.onRevealed()
  })
  const dismiss = useEvent(() => {
    silence(drum)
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
    done.current = false
    const start = () => {
      if (document.hidden || done.current) return
      clearTimeout(timer.current)
      setStage('drumroll')
      silence(drum)
      drum.current = playClubSound('drumroll')
      timer.current = setTimeout(() => {
        finish()
        setStage('revealed')
        // A break-even result gets the drumroll alone.
        const { kind } = latest.current
        if (kind !== 'other') playClubSound(kind === 'won' ? 'win' : 'lose')
      }, DRUMROLL_MS)
    }
    const onVisibility = () => {
      if (document.hidden) {
        clearTimeout(timer.current)
        silence(drum)
      } else start()
    }
    document.addEventListener('visibilitychange', onVisibility)
    start()
    return () => {
      clearTimeout(timer.current)
      silence(drum)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [key, finish])

  return (
    <Modal
      open={stage !== 'hidden'}
      setOpen={(open) => {
        if (!open) dismiss()
      }}
      size="sm"
      // Centred on a phone too, not a sheet at the bottom.
      className="self-center! px-6"
      ariaLabel={`Result: ${question}`}
      hideCloseButton
    >
      <div
        className={clsx(
          'sticker relative flex w-full flex-col items-center gap-4 px-6 py-7 text-center',
          stage === 'drumroll' && 'club-drumroll'
        )}
      >
        <p className="text-ink-700 line-clamp-2 text-sm font-semibold">{question}</p>
        {/* Announced as it changes, so a screen reader hears the outcome land. */}
        <div role="status" className="flex flex-col items-center gap-4">
          {stage === 'revealed' ? (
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
          ) : (
            <>
              <span aria-hidden className="text-6xl">
                ✉️
              </span>
              <p className="font-display text-2xl font-extrabold tracking-tight">
                And the answer is…
              </p>
            </>
          )}
        </div>
        <button
          type="button"
          className={clsx(
            'font-display min-h-11 rounded-full px-6 text-sm font-extrabold',
            stage === 'revealed'
              ? 'bg-primary-700 dark:bg-primary-500 border-ink-1000 dark:border-ink-300 sticker-press border-2 text-white'
              : 'text-ink-700'
          )}
          onClick={dismiss}
        >
          {stage === 'revealed' ? (result.kind === 'won' ? 'Nice' : 'Close') : 'Skip'}
        </button>
      </div>
    </Modal>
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
