import clsx from 'clsx'
import { useEffect, useState } from 'react'

import type { Glow } from './glow-renderer'
import { type Rgb, themeRgb } from './theme-colour'

type Tone = 'accent' | 'win'

// The still background, always there: what shows without WebGL, with
// reduced motion, and while the shader loads.
const STILL: Record<Tone, string> = {
  accent:
    'radial-gradient(ellipse at 25% 35%, rgb(var(--color-primary-500) / 0.16), transparent 60%), radial-gradient(ellipse at 80% 65%, rgb(var(--color-primary-300) / 0.2), transparent 55%)',
  win: 'radial-gradient(ellipse at 20% 30%, rgb(var(--color-yes-500) / 0.14), transparent 65%), radial-gradient(ellipse at 85% 70%, rgb(var(--color-primary-400) / 0.12), transparent 60%)',
}

// The shader's two colours: the theme's own, read when it starts.
const COLOURS: Record<Tone, [string, string]> = {
  accent: ['--color-primary-500', '--color-primary-300'],
  win: ['--color-yes-500', '--color-primary-400'],
}
const FALLBACK: Rgb = [37, 92, 221]

/**
 * A soft, drifting glow for celebration and ambience (decision Q34): a win,
 * and behind the welcome page. A small WebGL shader of our own draws it,
 * loaded only once a glow shows and motion is allowed, and paused while
 * it's off-screen or the tab is hidden. Without WebGL, or with reduced
 * motion, its still background shows instead.
 *
 * Fill the space it should cover with `className` (`absolute inset-0`).
 * With `burstSeconds` it plays once, then leaves the still background.
 */
export function GlowBackdrop(props: {
  tone?: Tone
  burstSeconds?: number
  /** False keeps it still. */
  play?: boolean
  className?: string
}) {
  const { tone = 'accent', burstSeconds, play = true, className } = props
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null)
  const [live, setLive] = useState(false)

  // Stops as soon as it shouldn't play: a finished celebration fades out
  // still, rather than drawing on under opacity-0.
  useEffect(() => {
    setLive(play && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }, [play])

  useEffect(() => {
    const backdrop = canvas?.parentElement
    if (!canvas || !backdrop) return
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let glow: Glow | undefined
    let active = true
    let onScreen = typeof IntersectionObserver === 'undefined'
    const sync = () => glow?.run(onScreen && !document.hidden)
    const end = () => {
      glow?.stop()
      glow = undefined
      if (active) setLive(false)
    }
    const onMotion = () => {
      if (motion.matches) end()
    }
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? undefined
        : new IntersectionObserver(([entry]) => {
            onScreen = entry.isIntersecting
            sync()
          })
    observer?.observe(backdrop)
    document.addEventListener('visibilitychange', sync)
    motion.addEventListener('change', onMotion)

    import('./glow-renderer')
      .then(({ startGlow }) => {
        if (!active) return
        glow = startGlow(canvas, {
          colours: [themeRgb(COLOURS[tone][0], FALLBACK), themeRgb(COLOURS[tone][1], FALLBACK)],
          strength: tone === 'win' ? 0.55 : 0.45,
          burstSeconds,
          onDone: end,
        })
        if (!glow) return end()
        canvas.style.opacity = '1'
        sync()
      })
      // The still background stays if the shader can't load.
      .catch(end)

    return () => {
      active = false
      observer?.disconnect()
      document.removeEventListener('visibilitychange', sync)
      motion.removeEventListener('change', onMotion)
      glow?.stop()
    }
  }, [canvas, tone, burstSeconds])

  return (
    <div
      aria-hidden
      className={clsx('pointer-events-none overflow-hidden', className)}
      style={{ backgroundImage: STILL[tone] }}
    >
      {live && (
        <canvas
          ref={setCanvas}
          data-testid="glow-canvas"
          className="h-full w-full opacity-0 transition-opacity duration-700"
        />
      )}
    </div>
  )
}
