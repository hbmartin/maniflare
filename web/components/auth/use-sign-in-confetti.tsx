import { useCallback, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { ErrorBoundary } from 'web/components/widgets/error-boundary'
import { FullscreenConfetti } from 'web/components/widgets/fullscreen-confetti'

/**
 * Full-screen confetti for a sign-in or onboarding form that is going ahead:
 * `play` starts a burst (none with reduced motion), and `confetti` renders
 * it. Call `play` from the submission itself, not the button's click, which
 * comes before the browser checks the form's fields.
 */
export function useSignInConfetti() {
  const lastId = useRef(0)
  const [burst, setBurst] = useState<{
    id: number
    width: number
    height: number
  }>()

  const play = useCallback(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    setBurst({
      id: ++lastId.current,
      width: window.innerWidth,
      height: window.innerHeight,
    })
  }, [])

  const confetti =
    burst &&
    createPortal(
      // react-confetti throws when the browser won't give it a 2D canvas (an
      // extension that blocks canvas, Safari past its canvas memory): then
      // there is no confetti, and the form goes on.
      <ErrorBoundary fallback={null}>
        <FullscreenConfetti
          key={burst.id}
          width={burst.width}
          height={burst.height}
          numberOfPieces={120}
          tweenDuration={350}
          aria-hidden="true"
          data-testid="sign-in-confetti"
          style={{ width: '100%', height: '100%', pointerEvents: 'none' }}
          onConfettiComplete={() =>
            setBurst((current) => (current === burst ? undefined : current))
          }
        />
      </ErrorBoundary>,
      document.body
    )

  return [play, confetti] as const
}
