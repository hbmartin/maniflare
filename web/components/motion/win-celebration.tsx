import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import { safeLocalStorage } from 'web/lib/util/local'
import { GlowBackdrop } from './glow-backdrop'
import { themeRgb } from './theme-colour'

// How long the celebration lasts: the confetti has fallen by then.
const CELEBRATION_MS = 4500

/**
 * A win on a resolved market (decision Q34): confetti, once, the first time
 * the Member sees their win, and a glow behind their result while it lasts.
 * Its code loads only on a win. With reduced motion there's neither.
 *
 * Put it inside the result's box, which it fills from behind: give the box
 * `relative isolate`.
 */
export function WinCelebration(props: { marketId: string; userId: string }) {
  const { marketId, userId } = props
  const [celebrating, setCelebrating] = useState(false)

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const key = celebratedKey(userId, marketId)
    if (safeLocalStorage?.getItem(key)) return
    // Waits until the page is seen, so a win opened in a background tab
    // still gets its moment.
    const start = () => {
      if (document.hidden) return
      document.removeEventListener('visibilitychange', start)
      safeLocalStorage?.setItem(key, '1')
      setCelebrating(true)
    }
    document.addEventListener('visibilitychange', start)
    start()
    return () => document.removeEventListener('visibilitychange', start)
  }, [marketId, userId])

  useEffect(() => {
    if (!celebrating) return
    const timer = setTimeout(() => setCelebrating(false), CELEBRATION_MS)
    // Turning on reduced motion mid-celebration ends it at once.
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onMotion = () => {
      if (motion.matches) setCelebrating(false)
    }
    motion.addEventListener('change', onMotion)
    return () => {
      clearTimeout(timer)
      motion.removeEventListener('change', onMotion)
    }
  }, [celebrating])

  return (
    <>
      <GlowBackdrop
        tone="win"
        play={celebrating}
        burstSeconds={CELEBRATION_MS / 1000}
        // Its tint shows only while it celebrates: no lasting decoration.
        className={clsx(
          'absolute -inset-2 -z-10 rounded-lg transition-opacity duration-700',
          !celebrating && 'opacity-0'
        )}
      />
      {celebrating && <Confetti />}
    </>
  )
}

export const celebratedKey = (userId: string, marketId: string) =>
  `win-celebrated-${userId}-${marketId}`

/** One burst of confetti over the page, from tsparticles, loaded for it. */
function Confetti() {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!canvas) return
    let active = true
    let destroy: (() => void) | undefined
    import('@tsparticles/confetti')
      .then(async ({ confetti }) => {
        if (!active) return
        const colors = confettiColours()
        const burst = { colors, count: 70, spread: 65, startVelocity: 42, ticks: 260 }
        // A burst from each lower corner, toward the middle.
        const fire = await confetti.create(canvas, {
          ...burst,
          angle: 60,
          position: { x: 0, y: 75 },
        })
        const container = await fire({ ...burst, angle: 120, position: { x: 100, y: 75 } })
        destroy = () => container?.destroy()
        if (!active) destroy()
      })
      // No confetti if the browser won't draw it; the result still shows.
      .catch(() => {})
    return () => {
      active = false
      destroy?.()
    }
  }, [canvas])

  return createPortal(
    <canvas
      ref={setCanvas}
      aria-hidden
      data-testid="win-confetti"
      className="pointer-events-none fixed inset-0 z-50 h-full w-full"
    />,
    document.body
  )
}

// The accent, Yes teal and a gold, from the theme.
function confettiColours() {
  const rgb = ([r, g, b]: number[]) => `rgb(${r}, ${g}, ${b})`
  return [
    rgb(themeRgb('--color-primary-500', [37, 92, 221])),
    rgb(themeRgb('--color-primary-300', [133, 189, 255])),
    rgb(themeRgb('--color-yes-500', [20, 184, 166])),
    rgb(themeRgb('--color-yes-300', [94, 234, 212])),
    '#fbbf24',
  ]
}
